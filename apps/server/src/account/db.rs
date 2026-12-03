//! SQLite: một kết nối dùng chung (Mutex) chạy trong `spawn_blocking`; migration theo `PRAGMA user_version`.
//! Nội dung bài / tiến độ lưu dạng JSON nén gzip (cột BLOB).

use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

use rusqlite::Connection;

use super::error::{ApiError, ApiResult};

/// Mỗi phần tử là một bước migration (chỉ thêm vào cuối, không sửa bước đã phát hành).
const MIGRATIONS: &[&str] = &[
    // 1: tài khoản, phiên, mã đăng nhập, bài + lịch sử, cộng tác, chia sẻ, tiến độ học.
    r#"
    CREATE TABLE users (
        id          TEXT PRIMARY KEY,
        email       TEXT NOT NULL UNIQUE,
        google_sub  TEXT UNIQUE,
        name        TEXT,
        created     INTEGER NOT NULL
    );
    CREATE TABLE sessions (
        token_hash  BLOB PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created     INTEGER NOT NULL,
        last_used   INTEGER NOT NULL,
        expires     INTEGER NOT NULL
    );
    CREATE INDEX sessions_user ON sessions(user_id);
    CREATE TABLE login_codes (
        email       TEXT PRIMARY KEY,
        code_hash   BLOB NOT NULL,
        link_hash   BLOB NOT NULL UNIQUE,
        expires     INTEGER NOT NULL,
        attempts    INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE pieces (
        id          TEXT PRIMARY KEY,
        owner       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        composer    TEXT,
        rev         INTEGER NOT NULL,
        modified    INTEGER NOT NULL,
        deleted     INTEGER NOT NULL DEFAULT 0,
        deleted_at  INTEGER,
        size        INTEGER NOT NULL,
        data        BLOB NOT NULL
    );
    CREATE INDEX pieces_owner ON pieces(owner);
    CREATE TABLE piece_history (
        piece_id    TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        rev         INTEGER NOT NULL,
        modified    INTEGER NOT NULL,
        author      TEXT,
        size        INTEGER NOT NULL,
        data        BLOB NOT NULL,
        PRIMARY KEY (piece_id, rev)
    );
    CREATE TABLE collaborators (
        piece_id    TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        email       TEXT NOT NULL,
        added       INTEGER NOT NULL,
        PRIMARY KEY (piece_id, email)
    );
    CREATE INDEX collaborators_email ON collaborators(email);
    CREATE TABLE shares (
        code            TEXT PRIMARY KEY,
        piece_id        TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        mode            TEXT NOT NULL,
        allow_download  INTEGER NOT NULL,
        title           TEXT,
        composer        TEXT,
        snapshot        BLOB,
        snapshot_rev    INTEGER,
        created         INTEGER NOT NULL
    );
    CREATE INDEX shares_piece ON shares(piece_id);
    CREATE TABLE progress (
        user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        rev         INTEGER NOT NULL,
        modified    INTEGER NOT NULL,
        data        BLOB NOT NULL
    );
    "#,
    // 2: quyền dùng (gói Free / dùng thử / Pro) theo tài khoản.
    r#"
    CREATE TABLE entitlements (
        user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        plan        TEXT NOT NULL,
        expires     INTEGER,
        trial_used  INTEGER NOT NULL DEFAULT 0,
        source      TEXT,
        updated     INTEGER NOT NULL
    );
    "#,
    // 3: thiết bị và phiên đăng nhập (L1).
    r#"
    ALTER TABLE sessions ADD COLUMN user_agent TEXT;
    ALTER TABLE sessions ADD COLUMN ip TEXT;
    ALTER TABLE sessions ADD COLUMN device_id TEXT;
    "#,
    // 4: bảng đơn hàng thanh toán (L3).
    r#"
    CREATE TABLE orders (
        id                TEXT PRIMARY KEY,
        user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        order_code        INTEGER NOT NULL UNIQUE,
        plan              TEXT NOT NULL,
        amount            INTEGER NOT NULL,
        currency          TEXT NOT NULL DEFAULT 'VND',
        status            TEXT NOT NULL,
        provider          TEXT NOT NULL DEFAULT 'payos',
        provider_order_id TEXT,
        payment_link      TEXT,
        qr_code           TEXT,
        created           INTEGER NOT NULL,
        paid_at           INTEGER,
        updated           INTEGER NOT NULL
    );
    CREATE INDEX orders_user ON orders(user_id);
    CREATE INDEX orders_code ON orders(order_code);
    "#,
    // 5: quản trị, mã khuyến mãi, báo cáo và nhật ký (L5).
    r#"
    CREATE TABLE promo_codes (
        code        TEXT PRIMARY KEY,
        plan        TEXT NOT NULL,
        days        INTEGER,
        max_uses    INTEGER NOT NULL,
        used_count  INTEGER NOT NULL DEFAULT 0,
        expires_at  INTEGER,
        created_at  INTEGER NOT NULL,
        created_by  TEXT NOT NULL
    );
    CREATE TABLE promo_redemptions (
        code        TEXT NOT NULL REFERENCES promo_codes(code) ON DELETE CASCADE,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        redeemed_at INTEGER NOT NULL,
        PRIMARY KEY (code, user_id)
    );
    CREATE TABLE reports (
        id          TEXT PRIMARY KEY,
        share_code  TEXT NOT NULL REFERENCES shares(code) ON DELETE CASCADE,
        reason      TEXT NOT NULL,
        details     TEXT,
        reporter_ip TEXT,
        created_at  INTEGER NOT NULL,
        resolved    INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE admin_logs (
        id          TEXT PRIMARY KEY,
        admin_email TEXT NOT NULL,
        action      TEXT NOT NULL,
        target      TEXT,
        details     TEXT,
        created_at  INTEGER NOT NULL
    );
    CREATE INDEX reports_share ON reports(share_code);
    CREATE INDEX admin_logs_time ON admin_logs(created_at);
    "#,
    // 6: lượt nhận dạng bản nhạc (OMR) trên máy chủ — hạn mức trang theo tháng (xem `quota.rs`).
    r#"
    CREATE TABLE omr_usage (
        job_id      TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        pages       INTEGER NOT NULL,
        created     INTEGER NOT NULL
    );
    CREATE INDEX omr_usage_user_time ON omr_usage(user_id, created);
    "#,
    // 7: chiến dịch khuyến mãi & thông báo popup (Campaigns).
    r#"
    CREATE TABLE campaigns (
        id           TEXT PRIMARY KEY,
        title        TEXT NOT NULL,
        badge        TEXT,
        content      TEXT NOT NULL,
        image_url    TEXT,
        action_type  TEXT NOT NULL,
        action_label TEXT NOT NULL,
        action_url   TEXT,
        promo_code   TEXT,
        target_plan  TEXT NOT NULL DEFAULT 'all',
        priority     INTEGER NOT NULL DEFAULT 0,
        start_at     INTEGER NOT NULL,
        end_at       INTEGER NOT NULL,
        active       INTEGER NOT NULL DEFAULT 1,
        created_at   INTEGER NOT NULL,
        created_by   TEXT NOT NULL
    );
    CREATE INDEX idx_campaigns_active ON campaigns(active, start_at, end_at, priority DESC);
    "#,
    // 8: lớp học — giáo viên, học trò, bài giao (xem `classes.rs`).
    r#"
    CREATE TABLE classes (
        id          TEXT PRIMARY KEY,
        owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        join_code   TEXT NOT NULL UNIQUE,
        created     INTEGER NOT NULL,
        archived    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX classes_owner ON classes(owner_id);
    CREATE TABLE class_members (
        class_id    TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined      INTEGER NOT NULL,
        PRIMARY KEY (class_id, user_id)
    );
    CREATE INDEX class_members_user ON class_members(user_id);
    CREATE TABLE class_assignments (
        id          TEXT PRIMARY KEY,
        class_id    TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        target      TEXT NOT NULL,
        title       TEXT,
        note        TEXT,
        due         INTEGER,
        created     INTEGER NOT NULL
    );
    CREATE INDEX class_assignments_class ON class_assignments(class_id, created);
    "#,
    // 9: giữ đơn hàng khi xoá tài khoản (chứng từ kế toán / thuế): user_id được đặt NULL thay vì xoá dây chuyền,
    // kèm email lúc mua để còn đối chiếu khi khách liên hệ hoàn tiền / hoá đơn.
    r#"
    CREATE TABLE orders_new (
        id                TEXT PRIMARY KEY,
        user_id           TEXT REFERENCES users(id) ON DELETE SET NULL,
        email             TEXT,
        order_code        INTEGER NOT NULL UNIQUE,
        plan              TEXT NOT NULL,
        amount            INTEGER NOT NULL,
        currency          TEXT NOT NULL DEFAULT 'VND',
        status            TEXT NOT NULL,
        provider          TEXT NOT NULL DEFAULT 'payos',
        provider_order_id TEXT,
        payment_link      TEXT,
        qr_code           TEXT,
        created           INTEGER NOT NULL,
        paid_at           INTEGER,
        updated           INTEGER NOT NULL
    );
    INSERT INTO orders_new (id, user_id, email, order_code, plan, amount, currency, status, provider, provider_order_id,
                            payment_link, qr_code, created, paid_at, updated)
        SELECT o.id, o.user_id, u.email, o.order_code, o.plan, o.amount, o.currency, o.status, o.provider,
               o.provider_order_id, o.payment_link, o.qr_code, o.created, o.paid_at, o.updated
        FROM orders o LEFT JOIN users u ON u.id = o.user_id;
    DROP TABLE orders;
    ALTER TABLE orders_new RENAME TO orders;
    CREATE INDEX orders_user ON orders(user_id);
    CREATE INDEX orders_code ON orders(order_code);
    "#,
    // 10: mật khẩu (Argon2id), mã email theo mục đích (đăng nhập / đăng ký / đặt lại mật khẩu), hàng đợi đồng bộ
    // khách hàng + đơn hàng sang Strapi (trigger tự xếp hàng mọi thay đổi, xem `cms_sync.rs`).
    r#"
    ALTER TABLE users ADD COLUMN password_hash TEXT;
    ALTER TABLE orders ADD COLUMN refunded_at INTEGER;
    ALTER TABLE orders ADD COLUMN refund_note TEXT;
    DROP TABLE login_codes;
    CREATE TABLE login_codes (
        email         TEXT NOT NULL,
        purpose       TEXT NOT NULL DEFAULT 'login',
        code_hash     BLOB NOT NULL,
        link_hash     BLOB NOT NULL UNIQUE,
        expires       INTEGER NOT NULL,
        attempts      INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT,
        name          TEXT,
        PRIMARY KEY (email, purpose)
    );
    CREATE TABLE cms_outbox (
        kind    TEXT NOT NULL,
        key     TEXT NOT NULL,
        gen     INTEGER NOT NULL DEFAULT 0,
        tries   INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (kind, key)
    );
    CREATE TRIGGER cms_user_ins AFTER INSERT ON users BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('user', NEW.id) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_user_upd AFTER UPDATE OF email, name, google_sub, password_hash ON users BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('user', NEW.id) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_user_del AFTER DELETE ON users BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('user', OLD.id) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_ent_ins AFTER INSERT ON entitlements BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('user', NEW.user_id) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_ent_upd AFTER UPDATE ON entitlements BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('user', NEW.user_id) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_order_ins AFTER INSERT ON orders BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('order', CAST(NEW.order_code AS TEXT)) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    CREATE TRIGGER cms_order_upd AFTER UPDATE OF user_id, status, paid_at, refunded_at, refund_note, provider_order_id ON orders BEGIN
        INSERT INTO cms_outbox (kind, key) VALUES ('order', CAST(NEW.order_code AS TEXT)) ON CONFLICT DO UPDATE SET gen = gen + 1, tries = 0, next_at = 0;
    END;
    INSERT INTO cms_outbox (kind, key) SELECT 'user', id FROM users;
    INSERT INTO cms_outbox (kind, key) SELECT 'order', CAST(order_code AS TEXT) FROM orders;
    "#,
    // 11: email đã dùng thử Pro — tách khỏi entitlements (bị xoá dây chuyền cùng tài khoản) để xoá tài khoản rồi đăng ký
    // lại không được dùng thử lần nữa. Chỉ lưu SHA-256 của email đã chuẩn hoá (xem `license::trial_email_hash`).
    // Dữ liệu cũ được điền ở `Db::init` (cần hàm băm, SQL thuần không làm được).
    r#"
    CREATE TABLE trial_history (
        email_hash BLOB PRIMARY KEY,
        used_at    INTEGER NOT NULL
    );
    "#,
    // 12: thông báo (xem `notify.rs`): tin cá nhân, tin quản trị gửi từ CMS (một bản, đối tượng xét lúc đọc) và trạng
    // thái đã đọc / đã ẩn của từng người với tin quản trị.
    r#"
    CREATE TABLE notifications (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind        TEXT NOT NULL,
        title_vi    TEXT NOT NULL,
        body_vi     TEXT NOT NULL,
        title_en    TEXT,
        body_en     TEXT,
        action      TEXT,
        image_url   TEXT,
        dedupe_key  TEXT,
        created     INTEGER NOT NULL,
        read_at     INTEGER
    );
    CREATE INDEX notifications_user ON notifications(user_id, created);
    CREATE UNIQUE INDEX notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TABLE broadcasts (
        id           TEXT PRIMARY KEY,
        kind         TEXT NOT NULL,
        title_vi     TEXT NOT NULL,
        body_vi      TEXT NOT NULL,
        title_en     TEXT,
        body_en      TEXT,
        action       TEXT,
        image_url    TEXT,
        audience     TEXT NOT NULL,
        send_at      INTEGER NOT NULL,
        expires_at   INTEGER NOT NULL,
        status       TEXT NOT NULL DEFAULT 'active',
        recipients   INTEGER NOT NULL DEFAULT 0,
        pushed_at    INTEGER,
        created      INTEGER NOT NULL,
        created_by   TEXT NOT NULL,
        cancelled_at INTEGER,
        cancelled_by TEXT
    );
    CREATE INDEX broadcasts_live ON broadcasts(status, send_at);
    CREATE TABLE broadcast_reads (
        broadcast_id TEXT NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        read_at      INTEGER,
        hidden       INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (broadcast_id, user_id)
    );
    CREATE INDEX broadcast_reads_user ON broadcast_reads(user_id);
    "#,
    // 13: cài đặt nhắc của tài khoản (lịch luyện tập, nhắc giữ chuỗi — JSON, xem `notify::Prefs`).
    r#"
    CREATE TABLE notification_prefs (
        user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        data        TEXT NOT NULL,
        updated     INTEGER NOT NULL
    );
    "#,
    // 14: email kèm thông báo (`email_state`: pending → sent / failed / skipped, tác vụ định kỳ gửi) và lịch học của lớp
    // (buổi một lần hoặc lặp hằng tuần tới `until`; `skipped` = JSON các buổi nghỉ, theo giờ bắt đầu ms — xem `schedule.rs`).
    r#"
    ALTER TABLE notifications ADD COLUMN email_state TEXT;
    CREATE INDEX notifications_email ON notifications(email_state) WHERE email_state = 'pending';
    CREATE TABLE class_sessions (
        id           TEXT PRIMARY KEY,
        class_id     TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        starts_at    INTEGER NOT NULL,
        duration_min INTEGER NOT NULL,
        title        TEXT,
        note         TEXT,
        weekly       INTEGER NOT NULL DEFAULT 0,
        until        INTEGER,
        skipped      TEXT NOT NULL DEFAULT '[]',
        created      INTEGER NOT NULL,
        updated      INTEGER NOT NULL
    );
    CREATE INDEX class_sessions_class ON class_sessions(class_id);
    "#,
    // 15: kênh đẩy khi app / tab đã đóng: Web Push (endpoint + khoá mã hoá) và FCM Android (token).
    // `push_state` chỉ áp dụng cho tin cá nhân; broadcasts dùng `pushed_at` để không đẩy lặp.
    r#"
    ALTER TABLE notifications ADD COLUMN push_state TEXT;
    CREATE INDEX notifications_push ON notifications(push_state, created) WHERE push_state = 'pending';
    CREATE TABLE push_subscriptions (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        platform    TEXT NOT NULL,
        endpoint    TEXT NOT NULL,
        p256dh     TEXT,
        auth        TEXT,
        created     INTEGER NOT NULL,
        updated     INTEGER NOT NULL,
        UNIQUE (user_id, platform, endpoint)
    );
    CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
    "#,
    // 16: AI soát bản nhận dạng PDF (`ai.rs`): lượt dùng theo tháng + cache kết quả theo hash (ảnh + XML + mô hình).
    r#"
    CREATE TABLE ai_usage (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created     INTEGER NOT NULL
    );
    CREATE INDEX ai_usage_user_time ON ai_usage(user_id, created);
    CREATE TABLE ai_cache (
        key         TEXT PRIMARY KEY,
        result      TEXT NOT NULL,
        created     INTEGER NOT NULL
    );
    "#,
    // 17: giới thiệu bạn bè (`referral.rs`): mã giới thiệu của mỗi tài khoản (tạo khi cần), lượt giới thiệu (mỗi tài
    // khoản được giới thiệu một lần, lúc tạo tài khoản) và mã giới thiệu đi kèm mã email đang chờ xác nhận (link trong
    // thư có thể mở ở trình duyệt khác). Xoá tài khoản → giữ dòng (đặt NULL) để vẫn đếm hạn mức thưởng của người giới thiệu.
    r#"
    CREATE TABLE referral_codes (
        user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        code        TEXT NOT NULL UNIQUE,
        created     INTEGER NOT NULL
    );
    CREATE TABLE referrals (
        id            INTEGER PRIMARY KEY,
        referee_id    TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
        referrer_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
        created       INTEGER NOT NULL,
        rewarded_at   INTEGER,
        order_code    INTEGER,
        referrer_days INTEGER NOT NULL DEFAULT 0,
        referee_days  INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX referrals_referrer ON referrals(referrer_id, rewarded_at);
    ALTER TABLE login_codes ADD COLUMN referral TEXT;
    "#,
    // 18: mã khuyến mãi khi mua (`promo.rs`): loại mã (`days` = tặng ngày qua đổi mã — mặc định cho mã cũ · `percent` /
    // `amount` = giảm giá · `bonus` = tặng thêm ngày khi mua gói có thời hạn), giá trị, gói áp dụng (danh sách cách nhau
    // bởi dấu phẩy, NULL = mọi gói), chỉ lần mua đầu, thời điểm bắt đầu. Đơn hàng ghi giá gốc, mã đã áp, số tiền giảm và
    // số ngày tặng thêm (hoàn tiền trừ cả phần tặng); lượt đổi mã ghi kèm đơn (đếm khi đơn được thanh toán).
    r#"
    ALTER TABLE promo_codes ADD COLUMN kind TEXT NOT NULL DEFAULT 'days';
    ALTER TABLE promo_codes ADD COLUMN value INTEGER;
    ALTER TABLE promo_codes ADD COLUMN plans TEXT;
    ALTER TABLE promo_codes ADD COLUMN first_purchase_only INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE promo_codes ADD COLUMN starts_at INTEGER;
    ALTER TABLE promo_redemptions ADD COLUMN order_code INTEGER;
    ALTER TABLE orders ADD COLUMN original_amount INTEGER;
    ALTER TABLE orders ADD COLUMN promo_code TEXT;
    ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN bonus_days INTEGER NOT NULL DEFAULT 0;
    "#,
    // 19: ẩn tin cá nhân thay vì xoá hàng — giữ `dedupe_key` để tác vụ định kỳ (nhắc chuỗi, sắp hết hạn, nhắc buổi học…)
    // không tạo lại tin người dùng đã xoá. Hàng vẫn bị dọn sau `notify::KEEP_DAYS` như cũ.
    r#"
    ALTER TABLE notifications ADD COLUMN hidden_at INTEGER;
    "#,
];

#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            let _ = std::fs::create_dir_all(dir);
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        Self::init(conn)
    }

    /// DB trong RAM (test đơn vị).
    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> rusqlite::Result<Self> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        migrate(&mut conn)?;
        backfill_trial_history(&conn)?;
        Ok(Self(Arc::new(Mutex::new(conn))))
    }

    #[cfg(test)]
    pub fn with_conn<R>(&self, f: impl FnOnce(&mut Connection) -> R) -> R {
        f(&mut self.0.lock().unwrap())
    }

    /// Chạy `f` với kết nối trong luồng blocking.
    pub async fn call<T, F>(&self, f: F) -> ApiResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection) -> ApiResult<T> + Send + 'static,
    {
        let db = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let mut conn = db.lock().unwrap_or_else(PoisonError::into_inner);
            f(&mut conn)
        })
        .await
        .map_err(|e| ApiError::internal(format!("luồng DB lỗi: {e}")))?
    }
}

/// Tài khoản đã dùng thử (hoặc đã có Pro — cờ `trial_used` cũng được đặt khi đó) mà chưa có trong `trial_history`
/// → thêm vào. Chạy mỗi lần mở DB, không trùng (INSERT OR IGNORE).
fn backfill_trial_history(conn: &Connection) -> rusqlite::Result<()> {
    let mut st = conn.prepare(
        "SELECT u.email, e.updated FROM entitlements e JOIN users u ON u.id = e.user_id WHERE e.trial_used = 1",
    )?;
    let rows: Vec<(String, i64)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    for (email, at) in rows {
        conn.execute(
            "INSERT OR IGNORE INTO trial_history (email_hash, used_at) VALUES (?1, ?2)",
            rusqlite::params![super::license::trial_email_hash(&email), at],
        )?;
    }
    Ok(())
}

fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current.max(0) as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_apply_once() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.0.lock().unwrap();
        let v: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() as i64);
    }

    #[test]
    fn orders_migration_keeps_rows_and_backfills_email() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        for (i, sql) in MIGRATIONS.iter().enumerate().take(8) {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", (i + 1) as i64).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO users (id, email, created) VALUES ('u1', 'a@example.com', 1);
             INSERT INTO orders (id, user_id, order_code, plan, amount, status, created, updated)
                 VALUES ('o1', 'u1', 42, 'pro_month', 99000, 'paid', 1, 1);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let email: String = conn.query_row("SELECT email FROM orders WHERE order_code = 42", [], |r| r.get(0)).unwrap();
        assert_eq!(email, "a@example.com");
        conn.execute("DELETE FROM users WHERE id = 'u1'", []).unwrap();
        let uid: Option<String> = conn.query_row("SELECT user_id FROM orders WHERE order_code = 42", [], |r| r.get(0)).unwrap();
        assert_eq!(uid, None);
    }

    #[test]
    fn reopen_file_keeps_version() {
        let dir = std::env::temp_dir().join(format!("piem-db-test-{}", uuid::Uuid::new_v4().simple()));
        let path = dir.join("t.db");
        drop(Db::open(&path).unwrap());
        let db = Db::open(&path).unwrap();
        let v: i64 = db.0.lock().unwrap().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() as i64);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
