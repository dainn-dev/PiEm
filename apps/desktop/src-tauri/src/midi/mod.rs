//! MIDI USB cho bản desktop (midir; trên Windows là WinMM).
//!
//! Lệnh (frontend gọi qua `invoke`, xem `web/src/input/midiTauri.ts`):
//! - `midi_list_inputs()` / `midi_list_outputs()` → `MidiDevice[]` (`{ id, name }`)
//! - `midi_status()` → `{ input: MidiDevice | null, output: MidiDevice | null }`
//! - `midi_connect_input({ id: string | null })` / `midi_connect_output({ id })` → `MidiDevice | null`;
//!   lỗi là chuỗi tiếng Việt (vd. thiết bị đang bị ứng dụng khác dùng).
//! - `midi_send({ messages: [{ bytes: number[], delayMs?: number }] })`: gửi ngay hoặc hẹn sau `delayMs`
//!   (bộ lên lịch phía Rust, xem `scheduler.rs`); thông điệp cùng giờ giữ thứ tự. Chưa có output thì bỏ qua.
//!
//! Sự kiện:
//! - `midi:input` — `{type:'on'|'off', midi, velocity}` hoặc `{type:'pedal', down}` (xem `parse.rs`).
//! - `midi:devices-changed` — `{ inputs, outputs, input, output }`: danh sách cổng đổi (cắm/rút, quét
//!   mỗi 1,5 s). Thiết bị đang kết nối mà biến mất thì kết nối bị đóng trước khi phát sự kiện.
//!
//! Id cổng: `"<tên>#<k>"` (xem `ports.rs`).

pub mod parse;
pub mod ports;
pub mod scheduler;

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use midir::{
    ConnectErrorKind, Ignore, MidiInput, MidiInputConnection, MidiInputPort, MidiOutput,
    MidiOutputConnection, MidiOutputPort,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use parse::{PedalFilter, parse_message};
use ports::{MidiDevice, devices_from_names, find_index};
use scheduler::Scheduler;

pub const EVENT_INPUT: &str = "midi:input";
pub const EVENT_DEVICES_CHANGED: &str = "midi:devices-changed";

const CLIENT_NAME: &str = "PiEm";
/// Chu kỳ quét danh sách cổng để phát hiện cắm/rút.
const HOTPLUG_POLL: Duration = Duration::from_millis(1500);
const MAX_DELAY_MS: f64 = 10_000.0;
const UNKNOWN_NAME: &str = "Thiết bị MIDI";

struct InputConn {
    device: MidiDevice,
    _conn: MidiInputConnection<PedalFilter>,
}

struct OutputConn {
    device: MidiDevice,
    conn: MidiOutputConnection,
}

impl OutputConn {
    /// Tắt mọi nốt và nhả pedal trên cả 16 kênh (trước khi đóng cổng, tránh kẹt nốt trên đàn).
    fn silence(&mut self) {
        for ch in 0..16u8 {
            let _ = self.conn.send(&[0xB0 | ch, 64, 0]);
            let _ = self.conn.send(&[0xB0 | ch, 123, 0]);
        }
    }
}

/// Trạng thái MIDI, quản lý bằng `tauri::State`.
pub struct MidiState {
    input: Mutex<Option<InputConn>>,
    /// Dùng chung với luồng gửi theo lịch.
    output: Arc<Mutex<Option<OutputConn>>>,
    scheduler: Scheduler,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Default for MidiState {
    fn default() -> Self {
        let output: Arc<Mutex<Option<OutputConn>>> = Arc::default();
        let out = Arc::clone(&output);
        let scheduler = Scheduler::spawn(move |bytes| {
            if let Some(o) = lock(&out).as_mut()
                && let Err(e) = o.conn.send(bytes)
            {
                eprintln!("MIDI out ({}): {e}", o.device.name);
            }
        });
        MidiState {
            input: Mutex::default(),
            output,
            scheduler,
        }
    }
}

impl MidiState {
    pub fn connect_output(&self, id: Option<&str>) -> Result<Option<MidiDevice>, String> {
        let mut slot = lock(&self.output);
        self.close_output(&mut slot, true);
        let Some(id) = id else { return Ok(None) };
        let mo = new_output()?;
        let (device, port) = output_ports(&mo)
            .into_iter()
            .find(|(d, _)| d.id == id)
            .ok_or_else(|| not_found(id))?;
        let conn = mo
            .connect(&port, "piem-out")
            .map_err(|e| connect_error_message(&device.name, e.kind()))?;
        *slot = Some(OutputConn {
            device: device.clone(),
            conn,
        });
        Ok(Some(device))
    }

    /// Đưa một loạt thông điệp vào lịch gửi; độ trễ tính từ cùng một mốc nên thông điệp cùng giờ giữ
    /// đúng thứ tự trong loạt. Có thông điệp sai thì không gửi gì.
    pub fn send(&self, messages: Vec<OutMessage>) -> Result<(), String> {
        if messages
            .iter()
            .any(|m| m.bytes.first().is_none_or(|&b| b < 0x80))
        {
            return Err("Thông điệp MIDI không hợp lệ (thiếu status byte).".into());
        }
        if lock(&self.output).is_none() {
            return Ok(());
        }
        let base = Instant::now();
        for m in messages {
            let delay = m
                .delay_ms
                .filter(|d| d.is_finite())
                .unwrap_or(0.0)
                .clamp(0.0, MAX_DELAY_MS);
            self.scheduler
                .push(base + Duration::from_secs_f64(delay / 1000.0), m.bytes);
        }
        Ok(())
    }

    fn status(&self) -> MidiStatus {
        MidiStatus {
            input: lock(&self.input).as_ref().map(|c| c.device.clone()),
            output: lock(&self.output).as_ref().map(|c| c.device.clone()),
        }
    }

    /// Đóng output hiện tại (huỷ lịch gửi, tắt nốt trên đàn).
    fn close_output(&self, slot: &mut Option<OutputConn>, silence: bool) {
        self.scheduler.clear();
        if let Some(mut old) = slot.take()
            && silence
        {
            old.silence();
        }
    }
}

/// Một thông điệp gửi ra: `{ bytes, delayMs? }`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutMessage {
    pub bytes: Vec<u8>,
    #[serde(default)]
    pub delay_ms: Option<f64>,
}

impl OutMessage {
    pub fn now(bytes: Vec<u8>) -> Self {
        OutMessage {
            bytes,
            delay_ms: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MidiStatus {
    pub input: Option<MidiDevice>,
    pub output: Option<MidiDevice>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DevicesChanged {
    pub inputs: Vec<MidiDevice>,
    pub outputs: Vec<MidiDevice>,
    pub input: Option<MidiDevice>,
    pub output: Option<MidiDevice>,
}

// ───────── liệt kê cổng ─────────

fn new_input() -> Result<MidiInput, String> {
    MidiInput::new(CLIENT_NAME).map_err(|e| format!("Không khởi tạo được MIDI (đầu vào): {e}"))
}

fn new_output() -> Result<MidiOutput, String> {
    MidiOutput::new(CLIENT_NAME).map_err(|e| format!("Không khởi tạo được MIDI (đầu ra): {e}"))
}

fn input_ports(mi: &MidiInput) -> Vec<(MidiDevice, MidiInputPort)> {
    let ports = mi.ports();
    let names: Vec<String> = ports
        .iter()
        .map(|p| mi.port_name(p).unwrap_or_else(|_| UNKNOWN_NAME.into()))
        .collect();
    devices_from_names(&names).into_iter().zip(ports).collect()
}

fn output_ports(mo: &MidiOutput) -> Vec<(MidiDevice, MidiOutputPort)> {
    let ports = mo.ports();
    let names: Vec<String> = ports
        .iter()
        .map(|p| mo.port_name(p).unwrap_or_else(|_| UNKNOWN_NAME.into()))
        .collect();
    devices_from_names(&names).into_iter().zip(ports).collect()
}

fn devices<P>(ports: Vec<(MidiDevice, P)>) -> Vec<MidiDevice> {
    ports.into_iter().map(|(d, _)| d).collect()
}

fn not_found(id: &str) -> String {
    let name = id.rsplit_once('#').map_or(id, |(n, _)| n);
    format!("Không tìm thấy thiết bị MIDI \"{name}\". Kiểm tra cáp USB và bật đàn rồi thử lại.")
}

/// Lỗi mở cổng → thông báo tiếng Việt. WinMM chỉ cho một ứng dụng mở một cổng MIDI tại một thời điểm
/// (`MMSYSERR_ALLOCATED`).
pub fn connect_error_message(name: &str, kind: ConnectErrorKind) -> String {
    match kind {
        ConnectErrorKind::InvalidPort => {
            format!("Thiết bị MIDI \"{name}\" không còn kết nối (có thể vừa bị rút ra).")
        }
        ConnectErrorKind::Other(msg) if msg.contains("MMSYSERR_ALLOCATED") => format!(
            "Thiết bị MIDI \"{name}\" đang được ứng dụng khác sử dụng. Trên Windows mỗi cổng MIDI chỉ mở \
             được bởi một ứng dụng: hãy đóng phần mềm đang dùng đàn (DAW, ứng dụng học đàn, trình duyệt \
             đang mở trang Web MIDI…) rồi thử lại."
        ),
        ConnectErrorKind::Other(msg) => format!(
            "Không mở được thiết bị MIDI \"{name}\" ({msg}). Nếu đàn đang mở trong ứng dụng khác, hãy đóng \
             ứng dụng đó rồi thử lại."
        ),
    }
}

// ───────── lệnh ─────────

#[tauri::command]
pub fn midi_list_inputs() -> Result<Vec<MidiDevice>, String> {
    Ok(devices(input_ports(&new_input()?)))
}

#[tauri::command]
pub fn midi_list_outputs() -> Result<Vec<MidiDevice>, String> {
    Ok(devices(output_ports(&new_output()?)))
}

#[tauri::command]
pub fn midi_status(state: State<'_, MidiState>) -> MidiStatus {
    state.status()
}

/// Kết nối đầu vào theo id (`None` = ngắt). Luôn mở lại cổng, kể cả khi id trùng cổng đang mở (cổng
/// cũ có thể đã chết nếu đàn bị rút rồi cắm lại giữa hai lần quét).
#[tauri::command]
pub fn midi_connect_input(
    app: AppHandle,
    state: State<'_, MidiState>,
    id: Option<String>,
) -> Result<Option<MidiDevice>, String> {
    let mut slot = lock(&state.input);
    *slot = None; // đóng cổng cũ trước khi mở (WinMM không cho mở trùng)
    let Some(id) = id else { return Ok(None) };
    let mut mi = new_input()?;
    mi.ignore(Ignore::All); // bỏ sysex, clock, active sensing ngay từ midir
    let (device, port) = input_ports(&mi)
        .into_iter()
        .find(|(d, _)| d.id == id)
        .ok_or_else(|| not_found(&id))?;
    let conn = mi
        .connect(
            &port,
            "piem-in",
            move |_stamp, bytes, filter: &mut PedalFilter| {
                if let Some(e) = parse_message(bytes).and_then(|e| filter.filter(e)) {
                    let _ = app.emit(EVENT_INPUT, e);
                }
            },
            PedalFilter::default(),
        )
        .map_err(|e| connect_error_message(&device.name, e.kind()))?;
    *slot = Some(InputConn {
        device: device.clone(),
        _conn: conn,
    });
    Ok(Some(device))
}

/// Kết nối đầu ra theo id (`None` = ngắt). Đổi/ngắt output thì huỷ lịch gửi và tắt nốt trên cổng cũ.
#[tauri::command]
pub fn midi_connect_output(
    state: State<'_, MidiState>,
    id: Option<String>,
) -> Result<Option<MidiDevice>, String> {
    state.connect_output(id.as_deref())
}

/// Gửi byte MIDI thô ra output (`delayMs` > 0: hẹn giờ gửi). Chưa có output thì bỏ qua.
#[tauri::command]
pub fn midi_send(state: State<'_, MidiState>, messages: Vec<OutMessage>) -> Result<(), String> {
    state.send(messages)
}

// ───────── cắm/rút ─────────

fn snapshot() -> Option<(Vec<MidiDevice>, Vec<MidiDevice>)> {
    Some((
        devices(input_ports(&new_input().ok()?)),
        devices(output_ports(&new_output().ok()?)),
    ))
}

/// Luồng nền quét danh sách cổng; đổi thì đóng kết nối tới thiết bị đã mất và phát
/// `midi:devices-changed`.
pub fn spawn_hotplug_watcher(app: AppHandle) {
    let spawned = thread::Builder::new()
        .name("midi-hotplug".into())
        .spawn(move || {
            let mut last = snapshot();
            loop {
                thread::sleep(HOTPLUG_POLL);
                let Some(now) = snapshot() else { continue };
                if last.as_ref() == Some(&now) {
                    continue;
                }
                let (inputs, outputs) = now.clone();
                last = Some(now);
                let state = app.state::<MidiState>();
                {
                    let mut slot = lock(&state.input);
                    if slot
                        .as_ref()
                        .is_some_and(|c| find_index(&inputs, &c.device.id).is_none())
                    {
                        *slot = None;
                    }
                }
                {
                    let mut slot = lock(&state.output);
                    if slot
                        .as_ref()
                        .is_some_and(|c| find_index(&outputs, &c.device.id).is_none())
                    {
                        state.close_output(&mut slot, false);
                    }
                }
                let MidiStatus { input, output } = state.status();
                let _ = app.emit(
                    EVENT_DEVICES_CHANGED,
                    DevicesChanged {
                        inputs,
                        outputs,
                        input,
                        output,
                    },
                );
            }
        });
    if let Err(e) = spawned {
        eprintln!("không tạo được luồng theo dõi thiết bị MIDI: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_device_message_is_vietnamese() {
        let msg = connect_error_message(
            "Digital Piano",
            ConnectErrorKind::Other(
                "could not create Windows MM MIDI input port (MMSYSERR_ALLOCATED)",
            ),
        );
        assert!(msg.contains("đang được ứng dụng khác sử dụng"), "{msg}");
        assert!(msg.contains("Digital Piano"));
        let msg = connect_error_message("X", ConnectErrorKind::InvalidPort);
        assert!(msg.contains("rút ra"));
    }

    #[test]
    fn not_found_strips_index() {
        assert!(not_found("Roland FP-30#0").contains("\"Roland FP-30\""));
    }

    #[test]
    fn list_ports_does_not_panic() {
        // Máy không có thiết bị MIDI vẫn phải liệt kê được (có thể rỗng).
        let _ = midi_list_inputs();
        let _ = midi_list_outputs();
    }

    /// Kết nối/gửi/ngắt thật qua cổng ra đầu tiên (Windows luôn có "Microsoft GS Wavetable Synth").
    /// Chỉ gửi CC (không phát ra tiếng).
    #[test]
    fn output_connect_send_disconnect() {
        let Some(dev) = midi_list_outputs().ok().and_then(|o| o.into_iter().next()) else {
            return;
        };
        let st = MidiState::default();
        assert_eq!(st.connect_output(Some(&dev.id)).unwrap(), Some(dev.clone()));
        st.send(vec![
            OutMessage {
                bytes: vec![0xB0, 7, 100],
                delay_ms: Some(20.0),
            },
            OutMessage::now(vec![0xB0, 7, 100]),
        ])
        .unwrap();
        assert!(st.send(vec![OutMessage::now(vec![])]).is_err());
        assert!(st.send(vec![OutMessage::now(vec![7, 100])]).is_err());
        thread::sleep(Duration::from_millis(60));
        // Mở cùng cổng lần 2: tuỳ driver, WinMM có thể báo bận (MMSYSERR_ALLOCATED).
        let st2 = MidiState::default();
        match st2.connect_output(Some(&dev.id)) {
            Ok(_) => println!("mở lần 2 được (driver cho dùng chung)"),
            Err(e) => println!("mở lần 2 lỗi: {e}"),
        }
        assert!(
            st.connect_output(Some("không có#0"))
                .unwrap_err()
                .contains("Không tìm thấy")
        );
        assert_eq!(st.connect_output(None).unwrap(), None);
        assert!(st.status().output.is_none());
        st.send(vec![OutMessage::now(vec![0xB0, 7, 100])]).unwrap(); // không có output: bỏ qua, không lỗi
    }
}
