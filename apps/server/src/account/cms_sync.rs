//! Đồng bộ khách hàng + đơn hàng sang Strapi (bộ sưu tập Customer / Order trong Content Manager).
//!
//! Máy chủ PiEm là nguồn gốc dữ liệu. Trigger SQLite (migration 10) xếp mọi thay đổi của `users`, `entitlements`,
//! `orders` vào `cms_outbox`; tác vụ nền này gom tối đa [`BATCH`] mục mỗi lượt, đọc trạng thái hiện tại rồi gửi
//! `POST {PIEM_CMS_URL}/api/piem-admin/sync` (Bearer `PIEM_ADMIN_TOKEN`, cùng token Strapi đã dùng gọi API admin).
//! Gửi được → xoá mục (nếu không bị xếp lại trong lúc gửi, nhờ `gen`); lỗi → thử lại với độ trễ tăng dần (tối đa 1 giờ).
//! Tài khoản đã xoá → gửi `deleted: true` để Strapi xoá Customer (đơn hàng giữ email lúc mua).
//!
//! Chiều ngược lại (đánh dấu hoàn tiền trong Strapi) đi qua `POST /api/admin/orders/{orderCode}/refund`.

use std::time::Duration;

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use super::AccountState;
use super::license::active_plan;

const BATCH: usize = 50;
const MAX_BACKOFF_MS: i64 = 3600 * 1000;

struct Item {
    kind: String,
    key: String,
    generation: i64,
    tries: i64,
}

fn user_payload(c: &Connection, id: &str, now: i64) -> rusqlite::Result<Value> {
    type Row = (String, Option<String>, i64, bool, bool);
    let row: Option<Row> = c
        .query_row(
            "SELECT email, name, created, google_sub IS NOT NULL, password_hash IS NOT NULL FROM users WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((email, name, created, google, has_password)) = row else {
        return Ok(json!({ "piemId": id, "deleted": true }));
    };
    let ent: Option<(Option<i64>, Option<String>, bool)> = c
        .query_row("SELECT expires, source, trial_used FROM entitlements WHERE user_id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0))
        })
        .optional()?;
    let plan = active_plan(c, id, now)?.unwrap_or("free");
    let (expires, source, trial_used) = ent.unwrap_or((None, None, false));
    Ok(json!({
        "piemId": id,
        "email": email,
        "name": name,
        "created": created,
        "google": google,
        "hasPassword": has_password,
        "plan": plan,
        "proExpires": if plan == "free" { None } else { expires },
        "planSource": source,
        "trialUsed": trial_used,
    }))
}

fn order_payload(c: &Connection, code: i64) -> rusqlite::Result<Option<Value>> {
    c.query_row(
        "SELECT order_code, user_id, email, plan, amount, currency, status, provider, provider_order_id, created, paid_at,
                refunded_at, refund_note
         FROM orders WHERE order_code = ?1",
        [code],
        |r| {
            Ok(json!({
                "orderCode": r.get::<_, i64>(0)?,
                "piemUserId": r.get::<_, Option<String>>(1)?,
                "email": r.get::<_, Option<String>>(2)?,
                "plan": r.get::<_, String>(3)?,
                "amount": r.get::<_, i64>(4)?,
                "currency": r.get::<_, String>(5)?,
                "status": r.get::<_, String>(6)?,
                "provider": r.get::<_, String>(7)?,
                "providerOrderId": r.get::<_, Option<String>>(8)?,
                "created": r.get::<_, i64>(9)?,
                "paidAt": r.get::<_, Option<i64>>(10)?,
                "refundedAt": r.get::<_, Option<i64>>(11)?,
                "refundNote": r.get::<_, Option<String>>(12)?,
            }))
        },
    )
    .optional()
}

/// Một lượt: lấy mục đến hạn, dựng payload. Trả `None` nếu không có gì để gửi.
fn take_batch(c: &Connection, now: i64) -> rusqlite::Result<Option<(Vec<Item>, Value)>> {
    let mut st = c.prepare(
        "SELECT kind, key, gen, tries FROM cms_outbox WHERE next_at <= ?1 ORDER BY kind DESC, next_at LIMIT ?2",
    )?;
    let items: Vec<Item> = st
        .query_map(params![now, BATCH as i64], |r| Ok(Item { kind: r.get(0)?, key: r.get(1)?, generation: r.get(2)?, tries: r.get(3)? }))?
        .collect::<rusqlite::Result<_>>()?;
    if items.is_empty() {
        return Ok(None);
    }
    let (mut users, mut orders) = (Vec::new(), Vec::new());
    for it in &items {
        match it.kind.as_str() {
            "user" => users.push(user_payload(c, &it.key, now)?),
            "order" => {
                if let Some(o) = it.key.parse().ok().map(|code| order_payload(c, code)).transpose()?.flatten() {
                    orders.push(o);
                }
            }
            _ => {}
        }
    }
    Ok(Some((items, json!({ "users": users, "orders": orders }))))
}

fn finish(c: &Connection, items: &[Item], ok: bool, now: i64) -> rusqlite::Result<()> {
    for it in items {
        if ok {
            c.execute("DELETE FROM cms_outbox WHERE kind = ?1 AND key = ?2 AND gen = ?3", params![it.kind, it.key, it.generation])?;
        } else {
            let delay = (5_000i64 << it.tries.min(20)).min(MAX_BACKOFF_MS);
            c.execute(
                "UPDATE cms_outbox SET tries = tries + 1, next_at = ?1 WHERE kind = ?2 AND key = ?3 AND gen = ?4",
                params![now + delay, it.kind, it.key, it.generation],
            )?;
        }
    }
    Ok(())
}

impl AccountState {
    /// Chạy tác vụ đồng bộ nếu có `PIEM_CMS_URL` và `PIEM_ADMIN_TOKEN`.
    pub fn spawn_cms_sync(self) {
        let (Some(url), Some(token)) = (self.cfg.cms_url.clone(), self.cfg.admin_token.clone()) else {
            eprintln!("CMS sync: tắt (thiếu PIEM_CMS_URL hoặc PIEM_ADMIN_TOKEN)");
            return;
        };
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = match reqwest::Client::builder().timeout(Duration::from_secs(20)).build() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("CMS sync: không tạo được HTTP client: {e}");
                return;
            }
        };
        let endpoint = format!("{}/api/piem-admin/sync", url.trim_end_matches('/'));
        eprintln!("CMS sync: {endpoint}");
        tokio::spawn(async move {
            let mut failing = false;
            loop {
                let now = self.now();
                let batch = self.db.call(move |c| Ok(take_batch(c, now)?)).await;
                let Ok(Some((items, body))) = batch else {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    continue;
                };
                let res = client.post(&endpoint).bearer_auth(&token).json(&body).send().await;
                let ok = match res {
                    Ok(r) if r.status().is_success() => true,
                    Ok(r) => {
                        let status = r.status();
                        let text = r.text().await.unwrap_or_default();
                        if !failing {
                            eprintln!("CMS sync: Strapi trả {status}: {}", text.chars().take(300).collect::<String>());
                        }
                        false
                    }
                    Err(e) => {
                        if !failing {
                            eprintln!("CMS sync: không gọi được Strapi: {e}");
                        }
                        false
                    }
                };
                if ok && failing {
                    eprintln!("CMS sync: đã kết nối lại");
                }
                failing = !ok;
                let now = self.now();
                let _ = self.db.call(move |c| Ok(finish(c, &items, ok, now)?)).await;
                if !ok {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::Db;

    #[test]
    fn triggers_queue_changes_and_gen_guards_delete() {
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|c| {
            c.execute("INSERT INTO users (id, email, created) VALUES ('u1', 'a@example.com', 1)", []).unwrap();
            c.execute(
                "INSERT INTO orders (id, user_id, email, order_code, plan, amount, status, created, updated)
                 VALUES ('o1', 'u1', 'a@example.com', 7, 'pro_month', 99000, 'pending', 1, 1)",
                [],
            )
            .unwrap();
            let (items, body) = take_batch(c, 10).unwrap().unwrap();
            assert_eq!(items.len(), 2);
            assert_eq!(body["users"][0]["email"], "a@example.com");
            assert_eq!(body["users"][0]["plan"], "free");
            assert_eq!(body["orders"][0]["orderCode"], 7);
            // Đổi trong lúc đang gửi → không bị xoá khỏi hàng đợi.
            c.execute("UPDATE orders SET status = 'paid' WHERE order_code = 7", []).unwrap();
            finish(c, &items, true, 10).unwrap();
            let left: Vec<String> =
                c.prepare("SELECT kind FROM cms_outbox").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
            assert_eq!(left, vec!["order".to_string()]);
            // Xoá tài khoản → gửi deleted.
            c.execute("DELETE FROM users WHERE id = 'u1'", []).unwrap();
            let (_, body) = take_batch(c, 10).unwrap().unwrap();
            assert_eq!(body["users"][0]["deleted"], true);
            assert_eq!(body["orders"][0]["piemUserId"], Value::Null);
        });
    }
}
