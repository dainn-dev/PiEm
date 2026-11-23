//! PiEm desktop: lệnh native cho frontend. Phase 3: MIDI (midir). Phase 4: OMR (Audiveris, xem `omr.rs`).
//! Cập nhật phần mềm: `update.rs` (tauri-plugin-updater).

// Chỉ có trên máy tính (Android: Web MIDI của WebView, không OMR / cập nhật tự động).
#[cfg(desktop)]
pub mod midi;
#[cfg(desktop)]
pub mod omr;
#[cfg(desktop)]
pub mod update;

use serde::Serialize;

#[derive(Serialize)]
struct AppInfo {
    version: &'static str,
    os: &'static str,
    keys: usize,
}

/// Lệnh thử IPC Rust ↔ frontend.
#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        keys: piano_core::KEY_COUNT,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(midi::MidiState::default())
        .manage(omr::OmrState::default())
        .manage(update::UpdateState::default())
        .setup(|app| {
            midi::spawn_hotplug_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            midi::midi_list_inputs,
            midi::midi_list_outputs,
            midi::midi_status,
            midi::midi_connect_input,
            midi::midi_connect_output,
            midi::midi_send,
            omr::omr_availability,
            omr::omr_transcribe,
            omr::omr_cancel,
            omr::omr_open_for_editing,
            update::update_config,
            update::update_check,
            update::update_download,
            update::update_install,
        ]);

    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![app_info]);

    builder.run(tauri::generate_context!()).expect("không khởi động được ứng dụng Tauri");
}
