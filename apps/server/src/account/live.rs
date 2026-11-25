//! Dạy trực tiếp: giáo viên bấm đàn, học trò của lớp thấy ngay trên đàn 3D của mình (phím sáng, bàn tay, hợp âm).
//!
//! | | |
//! |---|---|
//! | `POST /api/classes/{id}/live/ticket` | `{ ticket, role: "teacher" \| "student" }` — vé dùng một lần, hết hạn sau [`TICKET_TTL`] |
//! | `GET /api/classes/{id}/live` | `{ live, viewers, since }` (giáo viên hoặc học trò của lớp) |
//! | `GET /api/live/ws?ticket=…` | WebSocket (vai trò lấy từ vé) |
//!
//! Vé: WebSocket của trình duyệt không gửi được header `Authorization`, và token phiên không được nằm trên URL (log
//! của proxy) → client lấy vé bằng request có đăng nhập rồi mở WebSocket với vé. Vé gắn lớp + tài khoản + vai trò.
//!
//! Giao thức (JSON text, một tin một sự kiện):
//! - Giáo viên → máy chủ: `{"t":"on","m":60,"v":90}` (nhấn, m 21..108, v 1..127), `{"t":"off","m":60}`,
//!   `{"t":"pedal","d":true}`, `{"t":"reset"}` (nhả hết). Tin sai / quá tần suất bị bỏ (không đóng kết nối).
//! - Máy chủ → học trò: các tin trên (dạng chuẩn do máy chủ dựng lại, không chuyển nguyên văn), và
//!   `{"t":"state","on":bool,"teacher":"…","keys":[[m,v],…],"pedal":bool}` khi vừa vào / giáo viên vào / rời lớp /
//!   học trò bị tụt lại (tin cũ bị bỏ, gửi trạng thái đầy đủ thay thế).
//! - Máy chủ → giáo viên: `{"t":"viewers","n":3}` khi số người xem đổi; `{"t":"replaced"}` rồi đóng khi giáo viên mở
//!   kết nối mới ở máy khác (mỗi lớp một người phát).
//!
//! Chỉ ở trong bộ nhớ (không ghi DB): khởi động lại máy chủ thì client tự kết nối lại. Ping mỗi [`PING_EVERY`] để
//! proxy (nginx, Cloudflare) không cắt kết nối im lặng.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::ws::{Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{Notify, broadcast, watch};

use super::AccountState;
use super::auth::AuthUser;
use super::classes::{Access, access, check_id, class_head};
use super::error::{ApiError, ApiResult};
use super::limit::Rate;
use super::util::random_bytes;

/// Vé mở WebSocket còn hiệu lực trong khoảng này.
pub const TICKET_TTL: Duration = Duration::from_secs(60);
/// Số vé đang chờ tối đa (chặn dồn bộ nhớ).
const MAX_TICKETS: usize = 10_000;
/// Xin vé, theo tài khoản.
const TICKET_RATE: Rate = Rate::new(30, Duration::from_secs(60));
/// Tin của client tối đa (byte).
const MAX_MESSAGE: usize = 512;
/// Tần suất tin của giáo viên: hai tay chơi nhanh + pedal vẫn dưới mức này nhiều.
const NOTE_RATE_PER_SEC: f64 = 120.0;
const NOTE_BURST: f64 = 240.0;
const PING_EVERY: Duration = Duration::from_secs(20);
/// Hàng đợi tin của mỗi học trò; tụt quá thì nhận trạng thái đầy đủ thay cho các tin bị bỏ.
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
    teacher_name: String,
    expires: Instant,
}

struct Room {
    tx: broadcast::Sender<Utf8Bytes>,
    viewers: watch::Sender<usize>,
    /// Kết nối giáo viên đang phát: (mã kết nối, tín hiệu bị thay).
    teacher: Option<(u64, Arc<Notify>)>,
    teacher_name: String,
    /// Phím đang giữ → lực bấm.
    held: BTreeMap<u8, u8>,
    pedal: bool,
    /// Lúc giáo viên bắt đầu phát (ms), 0 khi không phát.
    since: i64,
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
        }
    }

    fn state_msg(&self) -> Utf8Bytes {
        let keys: Vec<[u8; 2]> = self.held.iter().map(|(&m, &v)| [m, v]).collect();
        json!({ "t": "state", "on": self.teacher.is_some(), "teacher": self.teacher_name, "keys": keys, "pedal": self.pedal })
            .to_string()
            .into()
    }

    fn idle(&self) -> bool {
        self.teacher.is_none() && *self.viewers.borrow() == 0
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
        hub.rooms.get(class_id).map(|r| (r.teacher.is_some(), *r.viewers.borrow(), r.since)).unwrap_or((false, 0, 0))
    }
}

// --- HTTP -------------------------------------------------------------------------------------------------------------

/// `POST /api/classes/{id}/live/ticket`
pub async fn ticket(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    state.limiter.check_api(&format!("live-ticket:{}", user.id), TICKET_RATE)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    let (role, teacher_name) = state
        .db
        .call(move |c| {
            let role = match access(c, &cid, &uid)? {
                Access::Owner => Role::Teacher,
                Access::Member => Role::Student,
            };
            Ok((role, class_head(c, &cid)?.2))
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
        hub.tickets.insert(ticket.clone(), Ticket { class_id: id, role, teacher_name, expires: now + TICKET_TTL });
    }
    Ok(Json(json!({ "ticket": ticket, "role": role.as_str() })).into_response())
}

/// `GET /api/classes/{id}/live`
pub async fn status(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let (cid, uid) = (id.clone(), user.id.clone());
    state.db.call(move |c| access(c, &cid, &uid).map(|_| ())).await?;
    let (live, viewers, since) = state.live.status(&id);
    Ok(Json(json!({ "live": live, "viewers": viewers, "since": if live { Some(since) } else { None } })).into_response())
}

#[derive(Deserialize)]
pub struct WsQuery {
    ticket: String,
}

/// `GET /api/live/ws?ticket=…`
pub async fn ws(State(state): State<AccountState>, Query(q): Query<WsQuery>, upgrade: WebSocketUpgrade) -> ApiResult<Response> {
    let ticket = {
        let mut hub = state.live.lock();
        hub.tickets.remove(&q.ticket).filter(|t| t.expires > Instant::now())
    };
    let Some(ticket) = ticket else {
        return Err(ApiError::unauthorized());
    };
    Ok(upgrade
        .max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| async move {
            match ticket.role {
                Role::Teacher => teacher(state, socket, ticket).await,
                Role::Student => student(state, socket, ticket.class_id).await,
            }
        }))
}

// --- WebSocket --------------------------------------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum TeacherMsg {
    On { m: u8, v: u8 },
    Off { m: u8 },
    Pedal { d: bool },
    Reset,
}

const MIDI_RANGE: std::ops::RangeInclusive<u8> = 21..=108;

/// Áp tin của giáo viên vào phòng; trả tin chuẩn để phát (None = tin không hợp lệ / không đổi gì).
fn apply(room: &mut Room, msg: TeacherMsg) -> Option<Utf8Bytes> {
    let out = match msg {
        TeacherMsg::On { m, v } => {
            if !MIDI_RANGE.contains(&m) || !(1..=127).contains(&v) {
                return None;
            }
            room.held.insert(m, v);
            json!({ "t": "on", "m": m, "v": v })
        }
        TeacherMsg::Off { m } => {
            room.held.remove(&m)?;
            json!({ "t": "off", "m": m })
        }
        TeacherMsg::Pedal { d } => {
            if room.pedal == d {
                return None;
            }
            room.pedal = d;
            json!({ "t": "pedal", "d": d })
        }
        TeacherMsg::Reset => {
            room.held.clear();
            room.pedal = false;
            return Some(room.state_msg());
        }
    };
    Some(out.to_string().into())
}

/// Xô token đơn giản cho tần suất tin của giáo viên.
struct Bucket {
    tokens: f64,
    last: Instant,
}

impl Bucket {
    fn take(&mut self) -> bool {
        let now = Instant::now();
        self.tokens = (self.tokens + now.duration_since(self.last).as_secs_f64() * NOTE_RATE_PER_SEC).min(NOTE_BURST);
        self.last = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

async fn teacher(state: AccountState, mut socket: WebSocket, ticket: Ticket) {
    let class_id = ticket.class_id;
    let kicked = Arc::new(Notify::new());
    let (conn, mut viewers) = {
        let mut hub = state.live.lock();
        hub.next_conn += 1;
        let conn = hub.next_conn;
        let room = hub.rooms.entry(class_id.clone()).or_insert_with(Room::new);
        if let Some((_, old)) = room.teacher.replace((conn, kicked.clone())) {
            old.notify_one();
        }
        room.teacher_name = ticket.teacher_name;
        room.held.clear();
        room.pedal = false;
        room.since = state.now();
        let _ = room.tx.send(room.state_msg());
        (conn, room.viewers.subscribe())
    };
    let n = *viewers.borrow_and_update();
    let mut replaced = socket.send(Message::Text(json!({ "t": "viewers", "n": n }).to_string().into())).await.is_err();
    let mut bucket = Bucket { tokens: NOTE_BURST, last: Instant::now() };
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.tick().await;
    while !replaced {
        tokio::select! {
            msg = socket.recv() => {
                let Some(Ok(msg)) = msg else { break };
                let Message::Text(text) = msg else {
                    if matches!(msg, Message::Close(_)) { break }
                    continue;
                };
                let Ok(parsed) = serde_json::from_str::<TeacherMsg>(text.as_str()) else { continue };
                if !bucket.take() {
                    continue;
                }
                let mut hub = state.live.lock();
                let Some(room) = hub.rooms.get_mut(&class_id) else { break };
                if room.teacher.as_ref().map(|t| t.0) != Some(conn) {
                    break;
                }
                if let Some(out) = apply(room, parsed) {
                    let _ = room.tx.send(out);
                }
            }
            _ = kicked.notified() => {
                let _ = socket.send(Message::Text(r#"{"t":"replaced"}"#.into())).await;
                replaced = true;
            }
            changed = viewers.changed() => {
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
    // Rời phòng (trừ khi đã bị kết nối mới thay chỗ): nhả hết phím, báo học trò.
    let mut hub = state.live.lock();
    if let Some(room) = hub.rooms.get_mut(&class_id)
        && room.teacher.as_ref().map(|t| t.0) == Some(conn)
    {
        room.teacher = None;
        room.held.clear();
        room.pedal = false;
        room.since = 0;
        let _ = room.tx.send(room.state_msg());
        if room.idle() {
            hub.rooms.remove(&class_id);
        }
    }
}

async fn student(state: AccountState, mut socket: WebSocket, class_id: String) {
    let (mut rx, first) = {
        let mut hub = state.live.lock();
        let room = hub.rooms.entry(class_id.clone()).or_insert_with(Room::new);
        room.viewers.send_modify(|n| *n += 1);
        (room.tx.subscribe(), room.state_msg())
    };
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.tick().await;
    if socket.send(Message::Text(first)).await.is_ok() {
        loop {
            tokio::select! {
                out = rx.recv() => {
                    let out = match out {
                        Ok(out) => out,
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            let hub = state.live.lock();
                            match hub.rooms.get(&class_id) {
                                Some(room) => room.state_msg(),
                                None => break,
                            }
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    };
                    if socket.send(Message::Text(out)).await.is_err() { break }
                }
                msg = socket.recv() => {
                    // Học trò không gửi gì ngoài pong / close.
                    match msg {
                        Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                        _ => {}
                    }
                }
                _ = ping.tick() => {
                    if socket.send(Message::Ping(Default::default())).await.is_err() { break }
                }
                _ = state.live.shutdown.notified() => break,
            }
        }
    }
    let _ = socket.send(Message::Close(None)).await;
    let mut hub = state.live.lock();
    if let Some(room) = hub.rooms.get_mut(&class_id) {
        room.viewers.send_modify(|n| *n = n.saturating_sub(1));
        if room.idle() {
            hub.rooms.remove(&class_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str) -> TeacherMsg {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn apply_validates_and_tracks_state() {
        let mut r = Room::new();
        assert_eq!(apply(&mut r, parse(r#"{"t":"on","m":60,"v":90}"#)).unwrap().as_str(), r#"{"m":60,"t":"on","v":90}"#);
        assert!(apply(&mut r, parse(r#"{"t":"on","m":10,"v":90}"#)).is_none(), "ngoài 88 phím");
        assert!(apply(&mut r, parse(r#"{"t":"on","m":61,"v":0}"#)).is_none(), "lực 0");
        assert!(apply(&mut r, parse(r#"{"t":"off","m":62}"#)).is_none(), "nhả phím không giữ");
        assert!(apply(&mut r, parse(r#"{"t":"pedal","d":true}"#)).is_some());
        assert!(apply(&mut r, parse(r#"{"t":"pedal","d":true}"#)).is_none(), "pedal không đổi");
        assert_eq!(r.held.len(), 1);
        let reset = apply(&mut r, parse(r#"{"t":"reset"}"#)).unwrap();
        assert!(reset.as_str().contains(r#""keys":[]"#) && reset.as_str().contains(r#""pedal":false"#));
        assert!(serde_json::from_str::<TeacherMsg>(r#"{"t":"on","m":300,"v":1}"#).is_err(), "m > u8");
    }
}
