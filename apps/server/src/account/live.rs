//! Dạy trực tiếp: giáo viên bấm đàn, cả lớp thấy ngay trên đàn 3D của mình (phím sáng, bàn tay, hợp âm). Trong phòng:
//! danh sách người đang ở trong lớp, học trò giơ tay, học trò xin chia sẻ phím đàn của mình (giáo viên duyệt), chat.
//!
//! | | |
//! |---|---|
//! | `POST /api/classes/{id}/live/ticket` | `{ ticket, role: "teacher" \| "student" }` — vé dùng một lần, hết hạn sau [`TICKET_TTL`] |
//! | `GET /api/classes/{id}/live` | `{ live, viewers, since }` (giáo viên hoặc học trò của lớp) |
//! | `GET /api/live/ws?ticket=…` | WebSocket (vai trò, tài khoản lấy từ vé) |
//! | `PUT /api/classes/{id}/live/song?name=` | (giáo viên, đang ở trong phòng) bài đang mở — khối byte do app tạo (JSON nén gzip), ≤ [`MAX_SONG_BYTES`] → `{ v }`; cả phòng nhận `song` |
//! | `GET /api/classes/{id}/live/song` | bài giáo viên đã gửi (giáo viên hoặc học trò của lớp); chưa có → 404 |
//!
//! Vé: WebSocket của trình duyệt không gửi được header `Authorization`, và token phiên không được nằm trên URL (log
//! của proxy) → client lấy vé bằng request có đăng nhập rồi mở WebSocket với vé. Vé gắn lớp + tài khoản + vai trò.
//!
//! Giao thức (JSON text, một tin một sự kiện). Tin sai / không có quyền / quá tần suất bị bỏ (không đóng kết nối).
//!
//! Client → máy chủ:
//! - Phím của **người đang phát** (giáo viên; hoặc học trò đang được chia sẻ): `{"t":"on","m":60,"v":90}` (m 21..108,
//!   v 1..127), `{"t":"off","m":60}`, `{"t":"pedal","d":true}`, `{"t":"reset"}` (nhả hết). Người khác gửi → bỏ.
//! - Học trò: `{"t":"hand","up":bool}` giơ / hạ tay; `{"t":"share","on":true}` xin chia sẻ phím đàn, `"on":false` thôi
//!   xin / dừng chia sẻ.
//! - Giáo viên: `{"t":"grant","u":uid}` cho học trò đang xin được chia sẻ (thay người đang chia sẻ nếu có),
//!   `{"t":"deny","u":uid}` từ chối, `{"t":"revoke"}` dừng chia sẻ (giáo viên phát lại), `{"t":"lower","u":uid}` hạ tay
//!   giúp học trò.
//! - Giáo viên: `{"t":"view","sheet":bool,"falling":bool,"song":v|null,"time":giây,"playing":bool,"rate":tỉ lệ}` — màn
//!   hình đang xem (bản nhạc, nốt rơi, bài nào, vị trí phát) để học trò xem theo; gửi khi đổi + mỗi giây khi đang phát.
//! - Mọi người: `{"t":"chat","text":"…"}` (≤ [`MAX_CHAT_CHARS`] ký tự). Máy chủ **không lưu** tin chat: chỉ chuyển cho
//!   người đang ở trong phòng lúc đó; vào sau không thấy tin cũ, rời phòng là mất.
//!
//! Máy chủ → client:
//! - `{"t":"welcome","me":uid,"role":"teacher"|"student"}` ngay khi vào.
//! - `{"t":"state","on":bool,"teacher":"…","keys":[[m,v],…],"pedal":bool,"src":uid|null,"presenter":"…"|null}` khi vừa
//!   vào / giáo viên vào, rời lớp / đổi người phát / bị tụt lại. `on` = giáo viên đang ở trong phòng; `src` = học trò
//!   đang chia sẻ (null = giáo viên phát). Phím (`on` / `off` / `pedal`) gửi cho **mọi người** (cả giáo viên khi học
//!   trò chia sẻ); máy của người đang phát tự bỏ qua phím của chính mình.
//! - `{"t":"roster","people":[{"id","name","role","hand":số thứ tự|null,"share":"asked"|"on"|null}]}` khi người vào /
//!   ra, giơ / hạ tay, xin / được / thôi chia sẻ.
//! - `{"t":"chat","from":uid,"name":"…","role":"…","text":"…","at":ms}`.
//! - `{"t":"song","v":số,"name":"…"}` khi giáo viên gửi bài mới (và ngay khi vào, nếu đã có) → tải ở `GET …/live/song`.
//! - `{"t":"view",…}` như giáo viên gửi (đã kiểm tra), và bản mới nhất ngay khi vào.
//! - Riêng giáo viên: `{"t":"viewers","n":3}` khi số học trò (mỗi tài khoản một lần) đổi; `{"t":"replaced"}` rồi đóng khi giáo viên mở
//!   kết nối mới ở máy khác (mỗi lớp một giáo viên phát).
//!
//! Bài và màn hình của giáo viên chỉ ở trong bộ nhớ của phòng (mất khi phòng trống). Giáo viên rời phòng → bỏ `view`
//! (người vào sau không xem theo màn hình cũ), dừng chia sẻ của học trò (đàn của lớp về "chưa dạy"). Học trò đang chia sẻ rời phòng → về
//! giáo viên phát. Chỉ ở trong bộ nhớ (không ghi DB): khởi động lại máy chủ thì client tự kết nối lại. Ping mỗi
//! [`PING_EVERY`] để proxy (nginx, Cloudflare) không cắt kết nối im lặng.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::ws::{Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::{Notify, broadcast, watch};

use super::AccountState;
use super::auth::AuthUser;
use super::classes::{Access, access, check_id, display_name};
use super::error::{ApiError, ApiResult};
use super::limit::Rate;
use super::util::random_bytes;

/// Vé mở WebSocket còn hiệu lực trong khoảng này.
pub const TICKET_TTL: Duration = Duration::from_secs(60);
/// Số vé đang chờ tối đa (chặn dồn bộ nhớ).
const MAX_TICKETS: usize = 10_000;
/// Xin vé, theo tài khoản.
const TICKET_RATE: Rate = Rate::new(30, Duration::from_secs(60));
/// Tin của client tối đa (byte) — đủ cho một tin chat [`MAX_CHAT_CHARS`] ký tự có dấu.
const MAX_MESSAGE: usize = 2048;
/// Bài giáo viên gửi tối đa (byte, đã nén).
pub const MAX_SONG_BYTES: usize = 2 * 1024 * 1024;
const MAX_SONG_NAME_CHARS: usize = 120;
/// Gửi bài, theo tài khoản.
const SONG_RATE: Rate = Rate::new(20, Duration::from_secs(60));
/// Tần suất tin `view` của giáo viên (gửi khi đổi + mỗi giây khi đang phát; tua kéo liên tục được gộp ở app).
const VIEW_RATE_PER_SEC: f64 = 10.0;
const VIEW_BURST: f64 = 30.0;
/// Độ dài tối đa một tin chat (ký tự).
pub const MAX_CHAT_CHARS: usize = 300;
/// Tần suất tin phím của người đang phát: hai tay chơi nhanh + pedal vẫn dưới mức này nhiều.
const NOTE_RATE_PER_SEC: f64 = 120.0;
const NOTE_BURST: f64 = 240.0;
/// Tần suất tin chat của mỗi kết nối.
const CHAT_RATE_PER_SEC: f64 = 1.0;
const CHAT_BURST: f64 = 5.0;
/// Tần suất tin giơ tay / chia sẻ / duyệt của mỗi kết nối (giáo viên có thể duyệt nhanh nhiều người).
const CONTROL_RATE_PER_SEC: f64 = 5.0;
const CONTROL_BURST: f64 = 20.0;
const PING_EVERY: Duration = Duration::from_secs(20);
/// Hàng đợi tin của mỗi kết nối; tụt quá thì nhận trạng thái đầy đủ thay cho các tin bị bỏ (tin chat bị bỏ thì mất).
const CHANNEL: usize = 512;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Role {
    Teacher,
    Student,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Teacher => "teacher",
            Role::Student => "student",
        }
    }
}

struct Ticket {
    class_id: String,
    role: Role,
    user_id: String,
    /// Tên hiển thị của người mở vé.
    name: String,
    expires: Instant,
}

/// Một kết nối trong phòng (một người có thể mở nhiều kết nối: hai tab, điện thoại + máy tính).
struct Peer {
    uid: String,
    name: String,
    role: Role,
}

struct Room {
    tx: broadcast::Sender<Utf8Bytes>,
    viewers: watch::Sender<usize>,
    /// Kết nối giáo viên đang phát: (mã kết nối, tín hiệu bị thay).
    teacher: Option<(u64, Arc<Notify>)>,
    teacher_name: String,
    /// Phím người đang phát giữ → lực bấm.
    held: BTreeMap<u8, u8>,
    pedal: bool,
    /// Lúc giáo viên bắt đầu phát (ms), 0 khi không phát.
    since: i64,
    /// Mọi kết nối trong phòng, theo thứ tự vào.
    peers: BTreeMap<u64, Peer>,
    /// Học trò đang giơ tay → số thứ tự giơ (giơ trước đứng trước).
    hands: HashMap<String, u64>,
    /// Học trò đang xin chia sẻ.
    asks: BTreeSet<String>,
    /// Học trò đang chia sẻ phím đàn (None = giáo viên phát).
    presenter: Option<String>,
    seq: u64,
    /// Bài giáo viên đang mở (đã gửi lên) và màn hình giáo viên đang xem (tin `view` đã chuẩn hoá).
    song: Option<SongBlob>,
    song_seq: u64,
    view: Option<Utf8Bytes>,
}

struct SongBlob {
    v: u64,
    name: String,
    data: axum::body::Bytes,
}

impl Room {
    fn new() -> Self {
        Self {
            tx: broadcast::channel(CHANNEL).0,
            viewers: watch::channel(0).0,
            teacher: None,
            teacher_name: String::new(),
            held: BTreeMap::new(),
            pedal: false,
            since: 0,
            peers: BTreeMap::new(),
            hands: HashMap::new(),
            asks: BTreeSet::new(),
            presenter: None,
            seq: 0,
            song: None,
            song_seq: 0,
            view: None,
        }
    }

    fn name_of(&self, uid: &str) -> Option<&str> {
        self.peers
            .values()
            .find(|p| p.uid == uid)
            .map(|p| p.name.as_str())
    }

    fn student_here(&self, uid: &str) -> bool {
        self.peers
            .values()
            .any(|p| p.uid == uid && p.role == Role::Student)
    }

    fn state_msg(&self) -> Utf8Bytes {
        let keys: Vec<[u8; 2]> = self.held.iter().map(|(&m, &v)| [m, v]).collect();
        let presenter = self.presenter.as_deref().and_then(|u| self.name_of(u));
        json!({
            "t": "state",
            "on": self.teacher.is_some(),
            "teacher": self.teacher_name,
            "keys": keys,
            "pedal": self.pedal,
            "src": self.presenter,
            "presenter": presenter,
        })
        .to_string()
        .into()
    }

    /// Danh sách người trong phòng (mỗi tài khoản một dòng, theo thứ tự vào).
    fn roster_msg(&self) -> Utf8Bytes {
        let mut seen = HashSet::new();
        let people: Vec<Value> = self
            .peers
            .values()
            .filter(|p| seen.insert(p.uid.as_str()))
            .map(|p| {
                let share = if self.presenter.as_deref() == Some(p.uid.as_str()) {
                    Some("on")
                } else if self.asks.contains(&p.uid) {
                    Some("asked")
                } else {
                    None
                };
                json!({ "id": p.uid, "name": p.name, "role": p.role.as_str(), "hand": self.hands.get(&p.uid), "share": share })
            })
            .collect();
        json!({ "t": "roster", "people": people })
            .to_string()
            .into()
    }

    /// Số người xem = số học trò khác nhau đang ở trong phòng (một học trò mở hai tab chỉ tính một).
    fn sync_viewers(&self) {
        let n = self.peers.values().filter(|p| p.role == Role::Student).map(|p| p.uid.as_str()).collect::<HashSet<_>>().len();
        self.viewers.send_if_modified(|v| std::mem::replace(v, n) != n);
    }

    fn song_msg(&self) -> Option<Utf8Bytes> {
        self.song.as_ref().map(|s| {
            json!({ "t": "song", "v": s.v, "name": s.name })
                .to_string()
                .into()
        })
    }

    fn send(&self, msg: Utf8Bytes) {
        let _ = self.tx.send(msg);
    }

    /// Đổi người phát (None = giáo viên): nhả hết phím của người cũ, báo cả phòng.
    fn set_presenter(&mut self, uid: Option<String>) {
        if self.presenter == uid {
            return;
        }
        self.presenter = uid;
        self.held.clear();
        self.pedal = false;
        self.send(self.state_msg());
    }

    /// Kết nối này đang được phát phím?
    fn is_source(&self, conn: u64) -> bool {
        let Some(peer) = self.peers.get(&conn) else {
            return false;
        };
        match &self.presenter {
            Some(u) => peer.role == Role::Student && peer.uid == *u,
            None => self.teacher.as_ref().map(|t| t.0) == Some(conn),
        }
    }
}

/// Phòng học trực tiếp của mọi lớp + vé đang chờ.
#[derive(Default)]
pub struct LiveHub {
    inner: Mutex<HubInner>,
    shutdown: Notify,
}

#[derive(Default)]
struct HubInner {
    rooms: HashMap<String, Room>,
    tickets: HashMap<String, Ticket>,
    next_conn: u64,
}

impl LiveHub {
    fn lock(&self) -> std::sync::MutexGuard<'_, HubInner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Đóng mọi kết nối (máy chủ sắp tắt — graceful shutdown của axum chờ kết nối đang mở).
    pub fn shutdown(&self) {
        self.shutdown.notify_waiters();
    }

    /// (đang phát, số người xem, bắt đầu lúc).
    fn status(&self, class_id: &str) -> (bool, usize, i64) {
        let hub = self.lock();
        hub.rooms
            .get(class_id)
            .map(|r| (r.teacher.is_some(), *r.viewers.borrow(), r.since))
            .unwrap_or((false, 0, 0))
    }
}

// --- HTTP -------------------------------------------------------------------------------------------------------------

/// `POST /api/classes/{id}/live/ticket`
pub async fn ticket(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    check_id(&id)?;
    state
        .limiter
        .check_api(&format!("live-ticket:{}", user.id), TICKET_RATE)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    let (role, name) = state
        .db
        .call(move |c| {
            let role = match access(c, &cid, &uid)? {
                Access::Owner => Role::Teacher,
                Access::Member => Role::Student,
            };
            let (name, email): (Option<String>, String) =
                c.query_row("SELECT name, email FROM users WHERE id = ?1", [&uid], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            Ok((role, display_name(name, &email)))
        })
        .await?;
    let ticket = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random_bytes::<24>());
    {
        let mut hub = state.live.lock();
        let now = Instant::now();
        hub.tickets.retain(|_, t| t.expires > now);
        if hub.tickets.len() >= MAX_TICKETS {
            return Err(ApiError::too_many(5));
        }
        hub.tickets.insert(
            ticket.clone(),
            Ticket {
                class_id: id,
                role,
                user_id: user.id,
                name,
                expires: now + TICKET_TTL,
            },
        );
    }
    Ok(Json(json!({ "ticket": ticket, "role": role.as_str() })).into_response())
}

/// `GET /api/classes/{id}/live`
pub async fn status(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    state
        .db
        .call(move |c| access(c, &cid, &uid).map(|_| ()))
        .await?;
    let (live, viewers, since) = state.live.status(&id);
    Ok(Json(
        json!({ "live": live, "viewers": viewers, "since": if live { Some(since) } else { None } }),
    )
    .into_response())
}

#[derive(Deserialize)]
pub struct SongQuery {
    name: Option<String>,
}

/// `PUT /api/classes/{id}/live/song?name=` — giáo viên gửi bài đang mở cho phòng (phải đang ở trong phòng).
pub async fn put_song(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(id): Path<String>,
    Query(q): Query<SongQuery>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    check_id(&id)?;
    state
        .limiter
        .check_api(&format!("live-song:{}", user.id), SONG_RATE)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    let role = state.db.call(move |c| access(c, &cid, &uid)).await?;
    if !matches!(role, Access::Owner) {
        return Err(ApiError::forbidden("Chỉ giáo viên gửi bài cho lớp"));
    }
    if body.is_empty() || body.len() > MAX_SONG_BYTES {
        return Err(ApiError::bad_request("Bài quá lớn để gửi cho lớp"));
    }
    let name: String = q
        .name
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SONG_NAME_CHARS)
        .collect();
    let mut hub = state.live.lock();
    let Some(room) = hub.rooms.get_mut(&id).filter(|r| r.teacher.is_some()) else {
        return Err(ApiError::new(
            axum::http::StatusCode::CONFLICT,
            "Bắt đầu dạy trực tiếp trước khi gửi bài".to_string(),
        ));
    };
    room.song_seq += 1;
    let v = room.song_seq;
    room.song = Some(SongBlob {
        v,
        name,
        data: body,
    });
    if let Some(msg) = room.song_msg() {
        room.send(msg);
    }
    Ok(Json(json!({ "v": v })).into_response())
}

/// `GET /api/classes/{id}/live/song` — bài giáo viên đã gửi (header `x-song-version`).
pub async fn get_song(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    state
        .db
        .call(move |c| access(c, &cid, &uid).map(|_| ()))
        .await?;
    let hub = state.live.lock();
    let Some(song) = hub.rooms.get(&id).and_then(|r| r.song.as_ref()) else {
        return Err(ApiError::not_found("Giáo viên chưa gửi bài nào"));
    };
    Ok((
        [
            (
                axum::http::header::CONTENT_TYPE,
                "application/octet-stream".to_string(),
            ),
            (axum::http::header::CACHE_CONTROL, "no-store".to_string()),
            (
                axum::http::HeaderName::from_static("x-song-version"),
                song.v.to_string(),
            ),
        ],
        song.data.clone(),
    )
        .into_response())
}

#[derive(Deserialize)]
pub struct WsQuery {
    ticket: String,
}

/// `GET /api/live/ws?ticket=…`
pub async fn ws(
    State(state): State<AccountState>,
    Query(q): Query<WsQuery>,
    upgrade: WebSocketUpgrade,
) -> ApiResult<Response> {
    let ticket = {
        let mut hub = state.live.lock();
        hub.tickets
            .remove(&q.ticket)
            .filter(|t| t.expires > Instant::now())
    };
    let Some(ticket) = ticket else {
        return Err(ApiError::unauthorized());
    };
    Ok(upgrade
        .max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| peer(state, socket, ticket)))
}

// --- Tin của client ---------------------------------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum ClientMsg {
    On {
        m: u8,
        v: u8,
    },
    Off {
        m: u8,
    },
    Pedal {
        d: bool,
    },
    Reset,
    Hand {
        up: bool,
    },
    Lower {
        u: String,
    },
    Share {
        on: bool,
    },
    Grant {
        u: String,
    },
    Deny {
        u: String,
    },
    Revoke,
    Chat {
        text: String,
    },
    View {
        sheet: bool,
        falling: bool,
        song: Option<u64>,
        time: f64,
        playing: bool,
        rate: f64,
    },
}

/// Tin phím của người đang phát.
enum KeyMsg {
    On { m: u8, v: u8 },
    Off { m: u8 },
    Pedal { d: bool },
    Reset,
}

const MIDI_RANGE: std::ops::RangeInclusive<u8> = 21..=108;

/// Áp tin phím vào phòng; trả tin chuẩn để phát (None = tin không hợp lệ / không đổi gì).
fn apply(room: &mut Room, msg: KeyMsg) -> Option<Utf8Bytes> {
    let out = match msg {
        KeyMsg::On { m, v } => {
            if !MIDI_RANGE.contains(&m) || !(1..=127).contains(&v) {
                return None;
            }
            room.held.insert(m, v);
            json!({ "t": "on", "m": m, "v": v })
        }
        KeyMsg::Off { m } => {
            room.held.remove(&m)?;
            json!({ "t": "off", "m": m })
        }
        KeyMsg::Pedal { d } => {
            if room.pedal == d {
                return None;
            }
            room.pedal = d;
            json!({ "t": "pedal", "d": d })
        }
        KeyMsg::Reset => {
            room.held.clear();
            room.pedal = false;
            return Some(room.state_msg());
        }
    };
    Some(out.to_string().into())
}

/// Tin chat đã làm sạch: bỏ ký tự điều khiển (trừ xuống dòng), cắt khoảng trắng hai đầu; rỗng / quá dài → None.
fn clean_chat(text: &str) -> Option<String> {
    let s: String = text
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .collect();
    let s = s.trim();
    (!s.is_empty() && s.chars().count() <= MAX_CHAT_CHARS).then(|| s.to_string())
}

/// Áp tin điều khiển (giơ tay, chia sẻ, chat) của kết nối `conn`; tự phát các thay đổi cho cả phòng.
fn control(room: &mut Room, conn: u64, msg: ClientMsg, now: i64) {
    let Some(me) = room.peers.get(&conn) else {
        return;
    };
    let (uid, name, role) = (me.uid.clone(), me.name.clone(), me.role);
    let teacher = role == Role::Teacher;
    let roster_changed = match msg {
        ClientMsg::Hand { up } if !teacher => {
            if up {
                if room.hands.contains_key(&uid) {
                    false
                } else {
                    room.seq += 1;
                    room.hands.insert(uid, room.seq);
                    true
                }
            } else {
                room.hands.remove(&uid).is_some()
            }
        }
        ClientMsg::Lower { u } if teacher => room.hands.remove(&u).is_some(),
        ClientMsg::Share { on: true } if !teacher => {
            room.presenter.as_deref() != Some(uid.as_str()) && room.asks.insert(uid)
        }
        ClientMsg::Share { on: false } if !teacher => {
            let asked = room.asks.remove(&uid);
            if room.presenter.as_deref() == Some(uid.as_str()) {
                room.set_presenter(None);
                true
            } else {
                asked
            }
        }
        ClientMsg::Grant { u } if teacher => {
            if !room.asks.remove(&u) || !room.student_here(&u) {
                return;
            }
            room.set_presenter(Some(u));
            true
        }
        ClientMsg::Deny { u } if teacher => room.asks.remove(&u),
        ClientMsg::Revoke if teacher => {
            if room.presenter.is_none() {
                return;
            }
            room.set_presenter(None);
            true
        }
        ClientMsg::View {
            sheet,
            falling,
            song,
            time,
            playing,
            rate,
        } if teacher => {
            if !time.is_finite()
                || !(0.0..=86_400.0).contains(&time)
                || !rate.is_finite()
                || !(0.1..=4.0).contains(&rate)
            {
                return;
            }
            let time = (time * 1000.0).round() / 1000.0;
            let msg: Utf8Bytes =
                json!({ "t": "view", "sheet": sheet, "falling": falling, "song": song, "time": time, "playing": playing, "rate": rate })
                    .to_string()
                    .into();
            room.view = Some(msg.clone());
            room.send(msg);
            false
        }
        ClientMsg::Chat { text } => {
            let Some(text) = clean_chat(&text) else {
                return;
            };
            room.send(
                json!({ "t": "chat", "from": uid, "name": name, "role": role.as_str(), "text": text, "at": now }).to_string().into(),
            );
            false
        }
        _ => false,
    };
    if roster_changed {
        room.send(room.roster_msg());
    }
}

/// Xô token đơn giản cho tần suất tin.
struct Bucket {
    tokens: f64,
    last: Instant,
    rate: f64,
    burst: f64,
}

impl Bucket {
    fn new(rate: f64, burst: f64) -> Self {
        Self {
            tokens: burst,
            last: Instant::now(),
            rate,
            burst,
        }
    }

    fn take(&mut self) -> bool {
        let now = Instant::now();
        self.tokens =
            (self.tokens + now.duration_since(self.last).as_secs_f64() * self.rate).min(self.burst);
        self.last = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

// --- WebSocket --------------------------------------------------------------------------------------------------------

async fn peer(state: AccountState, mut socket: WebSocket, ticket: Ticket) {
    let class_id = ticket.class_id;
    let role = ticket.role;
    let is_teacher = role == Role::Teacher;
    let kicked = Arc::new(Notify::new());
    let (conn, mut rx, mut viewers, first) = {
        let mut hub = state.live.lock();
        hub.next_conn += 1;
        let conn = hub.next_conn;
        let room = hub.rooms.entry(class_id.clone()).or_insert_with(Room::new);
        room.peers.insert(
            conn,
            Peer {
                uid: ticket.user_id.clone(),
                name: ticket.name.clone(),
                role,
            },
        );
        if is_teacher {
            if let Some((_, old)) = room.teacher.replace((conn, kicked.clone())) {
                old.notify_one();
            }
            room.teacher_name = ticket.name;
            if room.presenter.is_none() {
                room.held.clear();
                room.pedal = false;
            }
            room.since = state.now();
            room.send(room.state_msg());
        }
        room.sync_viewers();
        room.send(room.roster_msg());
        // Đăng ký sau khi đã phát cho người cũ: người mới nhận bản đầy đủ gửi thẳng bên dưới, không nhận trùng.
        let welcome: Utf8Bytes =
            json!({ "t": "welcome", "me": ticket.user_id, "role": role.as_str() })
                .to_string()
                .into();
        let mut first = vec![welcome, room.state_msg(), room.roster_msg()];
        first.extend(room.song_msg());
        first.extend(room.view.clone());
        (conn, room.tx.subscribe(), room.viewers.subscribe(), first)
    };
    let mut alive = true;
    for msg in first {
        if socket.send(Message::Text(msg)).await.is_err() {
            alive = false;
            break;
        }
    }
    if alive && is_teacher {
        let n = *viewers.borrow_and_update();
        alive = socket
            .send(Message::Text(
                json!({ "t": "viewers", "n": n }).to_string().into(),
            ))
            .await
            .is_ok();
    }
    let mut notes = Bucket::new(NOTE_RATE_PER_SEC, NOTE_BURST);
    let mut chats = Bucket::new(CHAT_RATE_PER_SEC, CHAT_BURST);
    let mut controls = Bucket::new(CONTROL_RATE_PER_SEC, CONTROL_BURST);
    let mut views = Bucket::new(VIEW_RATE_PER_SEC, VIEW_BURST);
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.tick().await;
    while alive {
        tokio::select! {
            out = rx.recv() => {
                let out = match out {
                    Ok(out) => vec![out],
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let hub = state.live.lock();
                        match hub.rooms.get(&class_id) {
                            Some(room) => vec![room.state_msg(), room.roster_msg()],
                            None => break,
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                };
                for msg in out {
                    if socket.send(Message::Text(msg)).await.is_err() { alive = false; break }
                }
            }
            msg = socket.recv() => {
                let Some(Ok(msg)) = msg else { break };
                let Message::Text(text) = msg else {
                    if matches!(msg, Message::Close(_)) { break }
                    continue;
                };
                let Ok(parsed) = serde_json::from_str::<ClientMsg>(text.as_str()) else { continue };
                let key = match parsed {
                    ClientMsg::On { m, v } => Some(KeyMsg::On { m, v }),
                    ClientMsg::Off { m } => Some(KeyMsg::Off { m }),
                    ClientMsg::Pedal { d } => Some(KeyMsg::Pedal { d }),
                    ClientMsg::Reset => Some(KeyMsg::Reset),
                    _ => None,
                };
                let now = state.now();
                let mut hub = state.live.lock();
                let Some(room) = hub.rooms.get_mut(&class_id) else { break };
                if is_teacher && room.teacher.as_ref().map(|t| t.0) != Some(conn) {
                    break; // đã bị kết nối mới thay chỗ
                }
                match key {
                    Some(key) => {
                        if room.is_source(conn) && notes.take()
                            && let Some(out) = apply(room, key)
                        {
                            room.send(out);
                        }
                    }
                    None => {
                        let bucket = match parsed {
                            ClientMsg::Chat { .. } => &mut chats,
                            ClientMsg::View { .. } => &mut views,
                            _ => &mut controls,
                        };
                        if bucket.take() {
                            control(room, conn, parsed, now);
                        }
                    }
                }
            }
            _ = kicked.notified() => {
                let _ = socket.send(Message::Text(r#"{"t":"replaced"}"#.into())).await;
                break;
            }
            changed = viewers.changed(), if is_teacher => {
                if changed.is_err() { break }
                let n = *viewers.borrow_and_update();
                if socket.send(Message::Text(json!({ "t": "viewers", "n": n }).to_string().into())).await.is_err() { break }
            }
            _ = ping.tick() => {
                if socket.send(Message::Ping(Default::default())).await.is_err() { break }
            }
            _ = state.live.shutdown.notified() => break,
        }
    }
    let _ = socket.send(Message::Close(None)).await;
    leave(&state, &class_id, conn);
}

/// Kết nối rời phòng: bỏ khỏi danh sách; người đó không còn kết nối nào → hạ tay, thôi xin / dừng chia sẻ.
/// Giáo viên (kết nối đang phát) rời → dừng phát, dừng cả chia sẻ của học trò.
fn leave(state: &AccountState, class_id: &str, conn: u64) {
    let mut hub = state.live.lock();
    let Some(room) = hub.rooms.get_mut(class_id) else {
        return;
    };
    let Some(me) = room.peers.remove(&conn) else {
        return;
    };
    room.sync_viewers();
    if room.teacher.as_ref().map(|t| t.0) == Some(conn) {
        room.teacher = None;
        room.since = 0;
        room.view = None;
        room.presenter = None;
        room.held.clear();
        room.pedal = false;
        room.send(room.state_msg());
    }
    if !room.peers.values().any(|p| p.uid == me.uid) {
        room.hands.remove(&me.uid);
        room.asks.remove(&me.uid);
        if room.presenter.as_deref() == Some(me.uid.as_str()) {
            room.set_presenter(None);
        }
    }
    if room.peers.is_empty() {
        hub.rooms.remove(class_id);
    } else {
        room.send(room.roster_msg());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(s: &str) -> KeyMsg {
        match serde_json::from_str::<ClientMsg>(s).unwrap() {
            ClientMsg::On { m, v } => KeyMsg::On { m, v },
            ClientMsg::Off { m } => KeyMsg::Off { m },
            ClientMsg::Pedal { d } => KeyMsg::Pedal { d },
            ClientMsg::Reset => KeyMsg::Reset,
            _ => panic!("không phải tin phím"),
        }
    }

    #[test]
    fn apply_validates_and_tracks_state() {
        let mut r = Room::new();
        assert_eq!(
            apply(&mut r, key(r#"{"t":"on","m":60,"v":90}"#))
                .unwrap()
                .as_str(),
            r#"{"m":60,"t":"on","v":90}"#
        );
        assert!(
            apply(&mut r, key(r#"{"t":"on","m":10,"v":90}"#)).is_none(),
            "ngoài 88 phím"
        );
        assert!(
            apply(&mut r, key(r#"{"t":"on","m":61,"v":0}"#)).is_none(),
            "lực 0"
        );
        assert!(
            apply(&mut r, key(r#"{"t":"off","m":62}"#)).is_none(),
            "nhả phím không giữ"
        );
        assert!(apply(&mut r, key(r#"{"t":"pedal","d":true}"#)).is_some());
        assert!(
            apply(&mut r, key(r#"{"t":"pedal","d":true}"#)).is_none(),
            "pedal không đổi"
        );
        assert_eq!(r.held.len(), 1);
        let reset = apply(&mut r, key(r#"{"t":"reset"}"#)).unwrap();
        assert!(
            reset.as_str().contains(r#""keys":[]"#) && reset.as_str().contains(r#""pedal":false"#)
        );
        assert!(
            serde_json::from_str::<ClientMsg>(r#"{"t":"on","m":300,"v":1}"#).is_err(),
            "m > u8"
        );
    }

    #[test]
    fn chat_is_cleaned() {
        assert_eq!(
            clean_chat("  chào cô \u{0007}\n "),
            Some("chào cô".to_string())
        );
        assert_eq!(
            clean_chat("dòng 1\ndòng 2"),
            Some("dòng 1\ndòng 2".to_string())
        );
        assert_eq!(clean_chat("   "), None);
        assert!(clean_chat(&"â".repeat(MAX_CHAT_CHARS)).is_some());
        assert!(clean_chat(&"â".repeat(MAX_CHAT_CHARS + 1)).is_none());
    }
}
