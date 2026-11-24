//! Nội dung học (khoá học, bài học, bài hát) đã phát hành — xem web/src/content/schema.ts.
//!
//! Bản phát hành = `{ catalog, packs }`, do `scripts/cms.mjs publish` dựng từ Strapi (đã kiểm tra bằng code của app) rồi
//! gửi lên `PUT /api/content/publish` (Bearer `PIEM_CONTENT_TOKEN`). Lưu thành `<content_dir>/release.json` (bản trước
//! giữ ở `release.prev.json`), nạp vào bộ nhớ khi khởi động.
//!
//! | | |
//! |---|---|
//! | `GET /api/content/catalog` | mục lục công khai; `ETag` = phiên bản, `If-None-Match` → 304; chưa phát hành → 404 |
//! | `GET /api/content/packs/{id}` | gói thân bài; gói Pro cần phiên (401) + quyền Pro / dùng thử còn hạn (403), trừ khi `PIEM_CONTENT_OPEN=1` |
//! | `PUT /api/content/publish` | thay bản phát hành → `{ version, packs, campaigns, promoCodes, prices, announced }`; sai / thiếu token → 401, máy chủ chưa đặt token → 403 |
//!
//! `announced`: có bài hát / bài học mới so với bản trước thì tạo một tin quản trị chung "Có nội dung học mới"
//! (`notify::content_broadcast`) → `"sent"` · `"cooldown"` (đã có tin như vậy trong 24 giờ qua) · `"duplicate"` (phiên bản
//! này đã báo) · `"no_users"`; không có gì mới → `null`.
//!
//! Ngoài `catalog` / `packs`, bản phát hành có thể kèm dữ liệu quản trị soạn trong Strapi (Strapi là nơi quản lý duy
//! nhất — máy chủ không còn API sửa hai thứ này):
//! - `campaigns`: chiến dịch / popup khuyến mãi → bảng `campaigns` (`created_by = 'cms'`).
//! - `promoCodes`: mã khuyến mãi → bảng `promo_codes` (giữ `used_count`, lịch sử đổi mã). Không ghi vào `content/` của repo
//!   (mã là bí mật) — chỉ `cms.mjs release` (kéo thẳng từ Strapi) gửi lên. Mỗi mã `{ code, kind?, days?, value?, plans?,
//!   firstPurchaseOnly?, maxUses?, startsAt?, expiresAt? }` — loại và điều kiện xem `promo.rs`.
//! - `prices`: bảng giá Pro (`{ proMonth, proYear, proLifetime }`, đồng; mục "Bảng giá" trong Strapi; kèm flash sale tuỳ
//!   chọn `salePercent`, `saleMonth` / `saleYear` / `saleLifetime`, `saleStartsAt`, `saleEndsAt`, `saleLabel`) →
//!   `<content_dir>/prices.json`, dùng khi tạo đơn và ở `GET /api/billing/plans`. Chưa có → giá mặc định
//!   (`billing::DEFAULT_PRICES`).
//! - Chiến dịch: `targetPlan` ∈ `all` · `free_only` (mặc định) · `trial` · `lapsed`; sai → 400.
//!
//! Danh sách có mặt = đầy đủ: chiến dịch CMS không còn trong danh sách → tắt (`active = 0`); mã CMS không còn → hết hạn
//! ngay (không xoá, để lịch sử đổi mã chặn đổi lại). Khoá vắng mặt → giữ nguyên dữ liệu cũ. Dữ liệu sai → 400, không
//! lưu gì.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path as UrlPath, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;
use serde_json::value::RawValue;

use super::AccountState;
use super::auth::AuthUser;
use super::error::{ApiError, ApiResult};
use super::license::active_plan;

/// Kích thước tối đa của một bản phát hành (JSON).
pub const MAX_RELEASE_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug)]
struct PackEntry {
    pro: bool,
    sha: String,
    body: Bytes,
}

#[derive(Debug)]
pub struct Release {
    version: String,
    catalog: Bytes,
    packs: HashMap<String, PackEntry>,
}

/// Bản phát hành đang phục vụ (đọc nhiều, ghi hiếm).
#[derive(Default)]
pub struct ContentStore {
    current: RwLock<Option<Arc<Release>>>,
    /// Bảng giá từ CMS (None = chưa phát hành giá → giá mặc định).
    prices: RwLock<Option<super::billing::Prices>>,
}

#[derive(Deserialize)]
struct PackInfo {
    id: String,
    sha: String,
    pro: bool,
}

#[derive(Deserialize)]
struct CatalogHead {
    version: String,
    packs: Vec<PackInfo>,
}

#[derive(Deserialize)]
struct PackHead {
    id: String,
}

#[derive(Deserialize)]
struct ReleaseIn<'a> {
    #[serde(borrow)]
    catalog: &'a RawValue,
    #[serde(borrow)]
    packs: Vec<&'a RawValue>,
    /// None = bản phát hành không kèm chiến dịch → giữ nguyên.
    #[serde(default)]
    campaigns: Option<Vec<CampaignPublishRow>>,
    #[serde(default, rename = "promoCodes")]
    promo_codes: Option<Vec<PromoPublishRow>>,
    /// Bảng giá từ Strapi. None = giữ giá đang dùng.
    #[serde(default)]
    prices: Option<super::billing::Prices>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PromoPublishRow {
    pub code: String,
    pub plan: Option<String>,
    /// Loại mã: `days` (mặc định) · `percent` · `amount` · `bonus` (xem `promo.rs`).
    pub kind: Option<String>,
    /// Mã `days`: số ngày Pro (None = không hết hạn).
    pub days: Option<i64>,
    /// `percent`: % giảm (1–90) · `amount`: số đồng giảm · `bonus`: số ngày tặng thêm.
    pub value: Option<i64>,
    /// Gói được áp (`pro_month` / `pro_year` / `pro_lifetime`); None / rỗng = mọi gói.
    pub plans: Option<Vec<String>>,
    /// Chỉ cho tài khoản chưa có đơn đã thanh toán.
    pub first_purchase_only: Option<bool>,
    /// 0 / None = không giới hạn lượt.
    pub max_uses: Option<i64>,
    /// Bắt đầu dùng được (ms epoch).
    pub starts_at: Option<i64>,
    /// Hạn dùng mã (ms epoch).
    pub expires_at: Option<i64>,
}

/// Mã khuyến mãi đã chuẩn hoá.
#[derive(Debug, PartialEq)]
struct PromoRow {
    code: String,
    plan: String,
    kind: &'static str,
    days: Option<i64>,
    value: Option<i64>,
    /// "pro_month,pro_year" (None = mọi gói).
    plans: Option<String>,
    first_purchase_only: bool,
    max_uses: i64,
    starts_at: Option<i64>,
    expires_at: Option<i64>,
}

fn check_promos(rows: Vec<PromoPublishRow>) -> Result<Vec<PromoRow>, String> {
    use super::promo::{Kind, PLAN_IDS};
    let mut seen = std::collections::HashSet::new();
    rows.into_iter()
        .map(|r| {
            let code = r.code.trim().to_uppercase();
            if !(3..=40).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return Err(format!("mã khuyến mãi \"{}\" không hợp lệ (3–40 ký tự A–Z, 0–9, - _)", r.code));
            }
            if !seen.insert(code.clone()) {
                return Err(format!("mã khuyến mãi {code} bị trùng"));
            }
            let plan = r.plan.unwrap_or_else(|| "pro".into());
            if plan != "pro" {
                return Err(format!("mã {code}: gói phải là pro"));
            }
            let kind_s = r.kind.as_deref().map(str::trim).filter(|k| !k.is_empty()).unwrap_or("days");
            let kind = Kind::parse(kind_s)
                .ok_or_else(|| format!("mã {code}: loại mã \"{kind_s}\" không hợp lệ (days / percent / amount / bonus)"))?;
            let max_uses = r.max_uses.unwrap_or(0);
            if max_uses < 0 {
                return Err(format!("mã {code}: số lượt không được âm"));
            }
            if let (Some(s), Some(e)) = (r.starts_at, r.expires_at)
                && s >= e
            {
                return Err(format!("mã {code}: thời gian bắt đầu phải trước hạn dùng"));
            }
            let mut plans: Vec<String> = Vec::new();
            for p in r.plans.unwrap_or_default() {
                let p = p.trim().to_string();
                if p.is_empty() || plans.contains(&p) {
                    continue;
                }
                if !PLAN_IDS.contains(&p.as_str()) {
                    return Err(format!("mã {code}: gói áp dụng \"{p}\" không hợp lệ (pro_month / pro_year / pro_lifetime)"));
                }
                plans.push(p);
            }
            let first = r.first_purchase_only.unwrap_or(false);
            let value = match kind {
                Kind::Days => {
                    if r.days.is_some_and(|d| !(1..=3650).contains(&d)) {
                        return Err(format!("mã {code}: số ngày phải từ 1 tới 3650"));
                    }
                    if r.value.is_some() {
                        return Err(format!("mã {code}: mã tặng ngày (days) dùng trường \"Số ngày Pro\", bỏ trống \"Giá trị\""));
                    }
                    if !plans.is_empty() || first {
                        return Err(format!(
                            "mã {code}: điều kiện gói / lần mua đầu chỉ áp cho mã khi mua (percent / amount / bonus), không cho mã tặng ngày"
                        ));
                    }
                    None
                }
                Kind::Percent => match r.value {
                    Some(v) if (1..=90).contains(&v) => Some(v),
                    v => return Err(format!("mã {code}: mã giảm % cần giá trị từ 1 tới 90 (đang là {v:?})")),
                },
                Kind::Amount => match r.value {
                    Some(v) if (1_000..=100_000_000).contains(&v) => Some(v),
                    v => return Err(format!("mã {code}: mã giảm tiền cần giá trị từ 1.000 tới 100.000.000 đ (đang là {v:?})")),
                },
                Kind::Bonus => {
                    let v = match r.value {
                        Some(v) if (1..=3650).contains(&v) => v,
                        v => return Err(format!("mã {code}: mã tặng thêm ngày cần giá trị từ 1 tới 3650 ngày (đang là {v:?})")),
                    };
                    if plans.iter().any(|p| p == "pro_lifetime") {
                        return Err(format!("mã {code}: mã tặng thêm ngày không áp cho gói trọn đời"));
                    }
                    if plans.is_empty() {
                        plans = vec!["pro_month".into(), "pro_year".into()];
                    }
                    Some(v)
                }
            };
            if kind != Kind::Days && r.days.is_some() {
                return Err(format!("mã {code}: trường \"Số ngày Pro\" chỉ dùng cho mã tặng ngày (days) — dùng \"Giá trị\""));
            }
            Ok(PromoRow {
                code,
                plan,
                kind: kind.as_str(),
                days: r.days,
                value,
                plans: (!plans.is_empty()).then(|| plans.join(",")),
                first_purchase_only: first,
                max_uses,
                starts_at: r.starts_at,
                expires_at: r.expires_at,
            })
        })
        .collect()
}

/// Đối tượng chiến dịch: mọi người · chỉ chưa có Pro · đang dùng thử · đã từng Pro / dùng thử nay hết (win-back).
pub const CAMPAIGN_TARGETS: [&str; 4] = ["all", "free_only", "trial", "lapsed"];

fn check_campaigns(rows: &[CampaignPublishRow]) -> Result<(), String> {
    for c in rows {
        if let Some(t) = c.target_plan.as_deref()
            && !CAMPAIGN_TARGETS.contains(&t)
        {
            return Err(format!("chiến dịch {}: đối tượng \"{t}\" không hợp lệ (all / free_only / trial / lapsed)", c.id));
        }
        if let Some(a) = c.action_type.as_deref()
            && !["upgrade", "link", "info"].contains(&a)
        {
            return Err(format!("chiến dịch {}: hành động \"{a}\" không hợp lệ (upgrade / link / info)", c.id));
        }
    }
    Ok(())
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CampaignPublishRow {
    pub id: String,
    pub title: String,
    pub badge: Option<String>,
    pub banner_url: Option<String>,
    pub content: String,
    pub action_type: Option<String>,
    pub action_label: Option<String>,
    pub action_url: Option<String>,
    pub promo_code: Option<String>,
    pub target_plan: Option<String>,
    pub priority: Option<i64>,
    pub start_at: Option<i64>,
    pub end_at: Option<i64>,
    pub active: Option<bool>,
}

/// Một bài hát / bài học mới: id + tên hai thứ tiếng (tên trống nếu mục lục không có).
#[derive(Clone, Debug, PartialEq)]
pub struct NewItem {
    pub id: String,
    pub title_vi: String,
    pub title_en: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct NewContent {
    pub songs: Vec<NewItem>,
    pub lessons: Vec<NewItem>,
}

impl NewContent {
    pub fn is_empty(&self) -> bool {
        self.songs.is_empty() && self.lessons.is_empty()
    }
}

/// Phần mục lục cần cho tin "nội dung mới" (các trường khác bỏ qua).
#[derive(Deserialize)]
struct CatalogItems {
    #[serde(default)]
    courses: Vec<CatCourse>,
    #[serde(default)]
    songs: Vec<Item>,
}

#[derive(Deserialize)]
struct CatCourse {
    #[serde(default)]
    units: Vec<CatUnit>,
}

#[derive(Deserialize)]
struct CatUnit {
    #[serde(default)]
    lessons: Vec<Item>,
}

#[derive(Deserialize, Default)]
struct Title {
    #[serde(default)]
    vi: String,
    #[serde(default)]
    en: String,
}

#[derive(Deserialize)]
struct Item {
    id: String,
    #[serde(default)]
    title: Title,
}

impl Item {
    fn to_new(&self) -> NewItem {
        NewItem { id: self.id.clone(), title_vi: self.title.vi.clone(), title_en: self.title.en.clone() }
    }
}

impl CatalogItems {
    fn read(raw: &[u8]) -> Option<Self> {
        serde_json::from_slice(raw).ok()
    }

    fn lessons(&self) -> impl Iterator<Item = &Item> {
        self.courses.iter().flat_map(|c| &c.units).flat_map(|u| &u.lessons)
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_'))
}

/// Đọc + kiểm tra một bản phát hành: mục lục có phiên bản; mỗi gói trong mục lục có thân, không thừa, id hợp lệ.
fn parse_release(raw: &[u8]) -> Result<Release, String> {
    let rel: ReleaseIn = serde_json::from_slice(raw).map_err(|e| format!("JSON không hợp lệ: {e}"))?;
    let head: CatalogHead = serde_json::from_str(rel.catalog.get()).map_err(|e| format!("mục lục không hợp lệ: {e}"))?;
    if head.version.is_empty() || head.version.len() > 64 {
        return Err("mục lục thiếu phiên bản".into());
    }
    let mut info: HashMap<&str, &PackInfo> = HashMap::new();
    for p in &head.packs {
        if !valid_id(&p.id) {
            return Err(format!("id gói không hợp lệ: {:?}", p.id));
        }
        if info.insert(&p.id, p).is_some() {
            return Err(format!("gói trùng: {}", p.id));
        }
    }
    let mut packs = HashMap::new();
    for body in &rel.packs {
        let id = serde_json::from_str::<PackHead>(body.get()).map_err(|e| format!("gói không hợp lệ: {e}"))?.id;
        let Some(p) = info.get(id.as_str()) else {
            return Err(format!("gói {id} không có trong mục lục"));
        };
        packs.insert(id, PackEntry { pro: p.pro, sha: p.sha.clone(), body: Bytes::copy_from_slice(body.get().as_bytes()) });
    }
    if let Some(missing) = info.keys().find(|id| !packs.contains_key(**id)) {
        return Err(format!("thiếu thân gói {missing}"));
    }
    Ok(Release { version: head.version, catalog: Bytes::copy_from_slice(rel.catalog.get().as_bytes()), packs })
}

/// Ghi chú sale cho log ("" nếu không có sale).
fn sale_note(p: &super::billing::Prices) -> String {
    if p.sale_percent.is_none() && p.sale_month.is_none() && p.sale_year.is_none() && p.sale_lifetime.is_none() {
        return String::new();
    }
    format!(
        " · sale {:?} ({:?}% / {:?} / {:?} / {:?}) {:?} → {:?}",
        p.sale_label, p.sale_percent, p.sale_month, p.sale_year, p.sale_lifetime, p.sale_starts_at, p.sale_ends_at
    )
}

fn release_path(dir: &Path) -> PathBuf {
    dir.join("release.json")
}

fn prices_path(dir: &Path) -> PathBuf {
    dir.join("prices.json")
}

impl ContentStore {
    /// Nạp bản đã phát hành từ đĩa (không có / hỏng → chưa có nội dung, ghi log).
    pub fn load(dir: &Path) -> Self {
        let store = Self::default();
        match std::fs::read(release_path(dir)) {
            Ok(raw) => match parse_release(&raw) {
                Ok(rel) => {
                    eprintln!("nội dung: bản {} ({} gói) — {}", rel.version, rel.packs.len(), dir.display());
                    *store.current.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(rel));
                }
                Err(e) => eprintln!("CẢNH BÁO: bản nội dung {} hỏng: {e}", release_path(dir).display()),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => eprintln!("nội dung: chưa phát hành ({})", dir.display()),
            Err(e) => eprintln!("CẢNH BÁO: không đọc được {}: {e}", release_path(dir).display()),
        }
        match std::fs::read(prices_path(dir)) {
            Ok(raw) => match serde_json::from_slice::<super::billing::Prices>(&raw).map_err(|e| e.to_string()).and_then(|p| p.check().map(|()| p)) {
                Ok(p) => {
                    eprintln!("bảng giá: {} / {} / {} đ (CMS){}", p.pro_month, p.pro_year, p.pro_lifetime, sale_note(&p));
                    *store.prices.write().unwrap_or_else(|e| e.into_inner()) = Some(p);
                }
                Err(e) => eprintln!("CẢNH BÁO: bảng giá {} hỏng ({e}) — dùng giá mặc định", prices_path(dir).display()),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => eprintln!("CẢNH BÁO: không đọc được {}: {e}", prices_path(dir).display()),
        }
        store
    }

    /// Bảng giá đang dùng: giá CMS đã phát hành, chưa có thì giá mặc định.
    pub fn prices(&self) -> super::billing::Prices {
        self.prices.read().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or(super::billing::DEFAULT_PRICES)
    }

    fn get(&self) -> Option<Arc<Release>> {
        self.current.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Bài hát / bài học có trong `raw_catalog` mà bản đang phục vụ chưa có (tin "nội dung mới"). Chỉ xét
    /// `songs[].id` và `courses[].units[].lessons[].id` — đổi gói, chương, khoá học không tính. None = lần phát hành đầu
    /// tiên hoặc mục lục không đọc được (khi đó không báo gì).
    pub fn new_content(&self, raw_catalog: &[u8]) -> Option<NewContent> {
        let old = self.get()?;
        let old = CatalogItems::read(&old.catalog)?;
        let new = CatalogItems::read(raw_catalog)?;
        let old_songs: HashSet<&str> = old.songs.iter().map(|s| s.id.as_str()).collect();
        let old_lessons: HashSet<&str> = old.lessons().map(|l| l.id.as_str()).collect();
        let songs = new.songs.iter().filter(|s| !old_songs.contains(s.id.as_str())).map(Item::to_new).collect();
        let lessons = new.lessons().filter(|l| !old_lessons.contains(l.id.as_str())).map(Item::to_new).collect();
        Some(NewContent { songs, lessons })
    }

    fn set(&self, rel: Release) {
        *self.current.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(rel));
    }
}

fn etag(v: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("\"{v}\"")).unwrap_or_else(|_| HeaderValue::from_static("\"0\""))
}

fn not_modified(headers: &HeaderMap, tag: &HeaderValue) -> bool {
    headers.get(header::IF_NONE_MATCH).is_some_and(|v| v.as_bytes().split(|&b| b == b',').any(|t| t.trim_ascii() == tag.as_bytes()))
}

fn json_bytes(body: Bytes, tag: HeaderValue, cache: &'static str) -> Response {
    let mut res = (StatusCode::OK, body).into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    h.insert(header::ETAG, tag);
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    res
}

fn cached(tag: HeaderValue, cache: &'static str) -> Response {
    let mut res = StatusCode::NOT_MODIFIED.into_response();
    res.headers_mut().insert(header::ETAG, tag);
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    res
}

fn unpublished() -> ApiError {
    ApiError::not_found("Chưa có nội dung học được phát hành")
}

pub async fn catalog(State(state): State<AccountState>, headers: HeaderMap) -> ApiResult<Response> {
    let rel = state.content.get().ok_or_else(unpublished)?;
    let tag = etag(&rel.version);
    const CACHE: &str = "no-cache";
    if not_modified(&headers, &tag) {
        return Ok(cached(tag, CACHE));
    }
    Ok(json_bytes(rel.catalog.clone(), tag, CACHE))
}

pub async fn pack(State(state): State<AccountState>, UrlPath(id): UrlPath<String>, headers: HeaderMap, user: Result<AuthUser, ApiError>) -> ApiResult<Response> {
    let rel = state.content.get().ok_or_else(unpublished)?;
    let p = rel.packs.get(&id).ok_or_else(|| ApiError::not_found("Không có gói nội dung này"))?;
    if p.pro && !state.cfg.content_open {
        let user = user?;
        let uid = user.id.clone();
        let now = state.now();
        let plan = state.db.call(move |c| Ok(active_plan(c, &uid, now)?)).await?;
        if plan.is_none() {
            return Err(ApiError::forbidden("Nội dung này thuộc gói Pro"));
        }
    }
    let tag = etag(&p.sha);
    // Gói Pro không được lưu ở cache dùng chung (proxy / CDN).
    let cache = if p.pro { "private, no-cache" } else { "public, max-age=300" };
    if not_modified(&headers, &tag) {
        return Ok(cached(tag, cache));
    }
    Ok(json_bytes(p.body.clone(), tag, cache))
}

/// So sánh hằng thời gian (token phát hành).
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub async fn publish(State(state): State<AccountState>, headers: HeaderMap, body: Bytes) -> ApiResult<Response> {
    let Some(expected) = state.cfg.content_token.as_deref() else {
        return Err(ApiError::forbidden("Máy chủ chưa bật phát hành nội dung (PIEM_CONTENT_TOKEN)"));
    };
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split_once(' '))
        .filter(|(s, _)| s.eq_ignore_ascii_case("bearer"))
        .map(|(_, t)| t.trim())
        .unwrap_or("");
    if !same(given.as_bytes(), expected.as_bytes()) {
        return Err(ApiError::unauthorized());
    }
    if body.len() > MAX_RELEASE_BYTES {
        return Err(ApiError::too_large("Bản phát hành quá lớn"));
    }
    let rel = parse_release(&body).map_err(|e| ApiError::bad_request(format!("Bản phát hành không hợp lệ: {e}")))?;
    // Chiến dịch / mã khuyến mãi từ Strapi: đọc + kiểm tra trước khi lưu, sai thì không đổi gì.
    let extra: ReleaseIn = serde_json::from_slice(&body).map_err(|e| ApiError::bad_request(format!("Bản phát hành không hợp lệ: {e}")))?;
    let campaigns = extra.campaigns;
    if let Some(c) = &campaigns {
        check_campaigns(c).map_err(|e| ApiError::bad_request(format!("Bản phát hành không hợp lệ: {e}")))?;
    }
    let promos = match extra.promo_codes {
        Some(rows) => Some(check_promos(rows).map_err(|e| ApiError::bad_request(format!("Bản phát hành không hợp lệ: {e}")))?),
        None => None,
    };
    let prices = extra.prices;
    if let Some(p) = &prices {
        p.check().map_err(|e| ApiError::bad_request(format!("Bản phát hành không hợp lệ: bảng giá: {e}")))?;
    }
    let dir = state.cfg.content_dir.clone();
    let raw = body.clone();
    let prices_file = prices.clone();
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        std::fs::create_dir_all(&dir)?;
        let path = release_path(&dir);
        let tmp = dir.join("release.json.tmp");
        std::fs::write(&tmp, &raw)?;
        if path.exists() {
            let _ = std::fs::copy(&path, dir.join("release.prev.json"));
        }
        std::fs::rename(&tmp, &path)?;
        if let Some(p) = prices_file {
            let tmp = dir.join("prices.json.tmp");
            std::fs::write(&tmp, serde_json::to_vec(&p).map_err(std::io::Error::other)?)?;
            std::fs::rename(&tmp, prices_path(&dir))?;
        }
        Ok(())
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(|e| ApiError::internal(format!("ghi bản nội dung: {e}")))?;
    let (version, packs) = (rel.version.clone(), rel.packs.len());
    let new_content = state.content.new_content(&rel.catalog).filter(|n| !n.is_empty());
    state.content.set(rel);
    eprintln!("nội dung: đã phát hành bản {version} ({packs} gói)");
    let has_prices = prices.is_some();
    if let Some(p) = prices {
        eprintln!("bảng giá: {} / {} / {} đ (CMS){}", p.pro_month, p.pro_year, p.pro_lifetime, sale_note(&p));
        *state.content.prices.write().unwrap_or_else(|e| e.into_inner()) = Some(p);
    }

    let now = state.now();
    let (n_camp, n_promo) = (campaigns.as_ref().map(Vec::len), promos.as_ref().map(Vec::len));
    if campaigns.is_some() || promos.is_some() {
        state
            .db
            .call(move |conn| {
                let tx = conn.transaction()?;
                if let Some(camps) = campaigns {
                    sync_campaigns(&tx, camps, now)?;
                }
                if let Some(promos) = promos {
                    sync_promos(&tx, promos, now)?;
                }
                tx.commit()?;
                Ok(())
            })
            .await?;
        eprintln!("CMS: đồng bộ {n_camp:?} chiến dịch, {n_promo:?} mã khuyến mãi");
    }

    // Bài hát / bài học mới → một tin quản trị chung (không nhân bản theo người dùng), tối đa một tin mỗi 24 giờ.
    let announced = match new_content {
        None => None,
        Some(nc) => {
            let (v, now) = (version.clone(), state.now());
            let res = state.db.call(move |c| Ok(super::notify::content_broadcast(c, &v, &nc, now)?)).await?;
            eprintln!("nội dung: tin bài mới — {}", res.as_str());
            Some(res.as_str())
        }
    };

    Ok(Json(json!({
        "version": version, "packs": packs, "campaigns": n_camp, "promoCodes": n_promo, "prices": has_prices,
        "announced": announced,
    }))
    .into_response())
}

/// Chiến dịch CMS: thêm / cập nhật theo id; chiến dịch CMS không còn trong danh sách → tắt.
fn sync_campaigns(tx: &rusqlite::Transaction<'_>, camps: Vec<CampaignPublishRow>, now: i64) -> rusqlite::Result<()> {
    let mut keep = std::collections::HashSet::new();
    for c in camps {
        let action_type = c.action_type.unwrap_or_else(|| "upgrade".into());
        let action_label = c.action_label.unwrap_or_else(|| match action_type.as_str() {
            "upgrade" => "Nâng cấp ngay".into(),
            "link" => "Xem chi tiết".into(),
            _ => "Đã hiểu".into(),
        });
        let target_plan = c.target_plan.unwrap_or_else(|| "free_only".into());
        let priority = c.priority.unwrap_or(10);
        let start_at = c.start_at.unwrap_or(now - 1000);
        let end_at = c.end_at.unwrap_or(now + 30 * 86_400_000);
        let active = c.active.unwrap_or(true);
        tx.execute(
            "INSERT INTO campaigns (id, title, badge, content, image_url, action_type, action_label, action_url, promo_code, target_plan, priority, start_at, end_at, active, created_at, created_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 'cms')
             ON CONFLICT(id) DO UPDATE SET
                title=excluded.title, badge=excluded.badge, content=excluded.content,
                image_url=excluded.image_url, action_type=excluded.action_type,
                action_label=excluded.action_label, action_url=excluded.action_url,
                promo_code=excluded.promo_code, target_plan=excluded.target_plan,
                priority=excluded.priority, start_at=excluded.start_at, end_at=excluded.end_at,
                active=excluded.active, created_by='cms'",
            rusqlite::params![c.id, c.title, c.badge, c.content, c.banner_url, action_type, action_label, c.action_url, c.promo_code, target_plan, priority, start_at, end_at, active, now],
        )?;
        keep.insert(c.id);
    }
    let ids: Vec<String> = tx
        .prepare("SELECT id FROM campaigns WHERE created_by = 'cms' AND active = 1")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in ids.iter().filter(|id| !keep.contains(*id)) {
        tx.execute("UPDATE campaigns SET active = 0 WHERE id = ?1", [id])?;
    }
    Ok(())
}

/// Mã khuyến mãi CMS: thêm / cập nhật (giữ số lượt đã dùng); mã CMS không còn trong danh sách → hết hạn ngay.
fn sync_promos(tx: &rusqlite::Transaction<'_>, promos: Vec<PromoRow>, now: i64) -> rusqlite::Result<()> {
    let mut keep = std::collections::HashSet::new();
    for p in promos {
        tx.execute(
            "INSERT INTO promo_codes (code, plan, days, max_uses, used_count, expires_at, created_at, created_by,
                                      kind, value, plans, first_purchase_only, starts_at)
             VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, 'cms', ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(code) DO UPDATE SET
                plan=excluded.plan, days=excluded.days, max_uses=excluded.max_uses,
                expires_at=excluded.expires_at, created_by='cms', kind=excluded.kind, value=excluded.value,
                plans=excluded.plans, first_purchase_only=excluded.first_purchase_only, starts_at=excluded.starts_at",
            rusqlite::params![
                p.code, p.plan, p.days, p.max_uses, p.expires_at, now, p.kind, p.value, p.plans, p.first_purchase_only, p.starts_at
            ],
        )?;
        keep.insert(p.code);
    }
    let codes: Vec<String> = tx
        .prepare("SELECT code FROM promo_codes WHERE created_by = 'cms' AND (expires_at IS NULL OR expires_at > ?1)")?
        .query_map([now], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for code in codes.iter().filter(|c| !keep.contains(*c)) {
        tx.execute("UPDATE promo_codes SET expires_at = ?1 WHERE code = ?2", rusqlite::params![now, code])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const REL: &str = r#"{"catalog":{"version":"v1","packs":[{"id":"song.a","sha":"s1","size":2,"pro":false},{"id":"song.b","sha":"s2","size":2,"pro":true}]},
        "packs":[{"id":"song.a","songs":{}},{"id":"song.b","songs":{}}]}"#;

    #[test]
    fn parses_valid_release() {
        let rel = parse_release(REL.as_bytes()).unwrap();
        assert_eq!(rel.version, "v1");
        assert!(rel.packs["song.b"].pro);
        assert!(!rel.packs["song.a"].pro);
    }

    #[test]
    fn rejects_missing_or_extra_pack() {
        let missing = REL.replace(r#",{"id":"song.b","songs":{}}"#, "");
        assert!(parse_release(missing.as_bytes()).unwrap_err().contains("thiếu"));
        let extra = REL.replace(r#"{"id":"song.a","songs":{}}"#, r#"{"id":"song.a","songs":{}},{"id":"song.c"}"#);
        assert!(parse_release(extra.as_bytes()).unwrap_err().contains("không có trong mục lục"));
        let bad = REL.replace("song.a", "../x");
        assert!(parse_release(bad.as_bytes()).is_err());
    }
}
