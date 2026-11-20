//! Công cụ kiểm tra MIDI không cần mở app:
//!
//! ```sh
//! cargo run -p piem-desktop --example midi_ports                       # liệt kê cổng + id
//! cargo run -p piem-desktop --example midi_ports -- monitor "<id vào>"  # in sự kiện từ đàn (Ctrl+C để thoát)
//! cargo run -p piem-desktop --example midi_ports -- play "<id ra>"      # phát gam Đô trưởng ra đàn
//! cargo run -p piem-desktop --example midi_ports -- loopback "<id ra>" "<id vào>"  # gửi rồi nhận lại
//! ```

use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use midir::{Ignore, MidiInput, MidiOutput};
use piem_desktop_lib::midi::parse::{MidiInputEvent, PedalFilter, parse_message};
use piem_desktop_lib::midi::ports::{MidiDevice, devices_from_names};

fn inputs(mi: &MidiInput) -> Vec<(MidiDevice, midir::MidiInputPort)> {
    let ports = mi.ports();
    let names: Vec<String> = ports
        .iter()
        .map(|p| mi.port_name(p).unwrap_or_default())
        .collect();
    devices_from_names(&names).into_iter().zip(ports).collect()
}

fn outputs(mo: &MidiOutput) -> Vec<(MidiDevice, midir::MidiOutputPort)> {
    let ports = mo.ports();
    let names: Vec<String> = ports
        .iter()
        .map(|p| mo.port_name(p).unwrap_or_default())
        .collect();
    devices_from_names(&names).into_iter().zip(ports).collect()
}

fn open_out(id: &str) -> midir::MidiOutputConnection {
    let mo = MidiOutput::new("piem-tool").unwrap();
    let (_, port) = outputs(&mo)
        .into_iter()
        .find(|(d, _)| d.id == id)
        .expect("không thấy cổng ra");
    mo.connect(&port, "piem-tool-out")
        .expect("không mở được cổng ra")
}

fn open_in(
    id: &str,
    tx: mpsc::Sender<(Instant, MidiInputEvent)>,
) -> midir::MidiInputConnection<PedalFilter> {
    let mut mi = MidiInput::new("piem-tool").unwrap();
    mi.ignore(Ignore::All);
    let (_, port) = inputs(&mi)
        .into_iter()
        .find(|(d, _)| d.id == id)
        .expect("không thấy cổng vào");
    mi.connect(
        &port,
        "piem-tool-in",
        move |_, bytes, f: &mut PedalFilter| {
            if let Some(e) = parse_message(bytes).and_then(|e| f.filter(e)) {
                let _ = tx.send((Instant::now(), e));
            }
        },
        PedalFilter::default(),
    )
    .expect("không mở được cổng vào")
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        [] => {
            for (d, _) in inputs(&MidiInput::new("piem-tool").unwrap()) {
                println!("VÀO  {:<40} id={}", d.name, d.id);
            }
            for (d, _) in outputs(&MidiOutput::new("piem-tool").unwrap()) {
                println!("RA   {:<40} id={}", d.name, d.id);
            }
        }
        ["monitor", id] => {
            let (tx, rx) = mpsc::channel();
            let _conn = open_in(id, tx);
            println!("Đang nghe {id} — bấm phím/đạp pedal trên đàn…");
            for (_, e) in rx {
                println!("{}", serde_json_like(&e));
            }
        }
        ["play", id] => {
            let mut out = open_out(id);
            for midi in [60u8, 62, 64, 65, 67, 69, 71, 72] {
                out.send(&[0x90, midi, 80]).unwrap();
                thread::sleep(Duration::from_millis(250));
                out.send(&[0x80, midi, 0]).unwrap();
            }
        }
        ["loopback", out_id, in_id] => {
            let (tx, rx) = mpsc::channel();
            let _conn = open_in(in_id, tx);
            let mut out = open_out(out_id);
            let msgs: [&[u8]; 6] = [
                &[0x90, 60, 100],
                &[0xFE],
                &[0xB0, 64, 127],
                &[0xB0, 64, 100],
                &[0x90, 60, 0],
                &[0x80, 62, 64],
            ];
            let sent = Instant::now();
            for m in msgs {
                out.send(m).unwrap();
            }
            let mut got = Vec::new();
            while let Ok((t, e)) = rx.recv_timeout(Duration::from_millis(500)) {
                println!(
                    "{:>6.2} ms  {}",
                    (t - sent).as_secs_f64() * 1000.0,
                    serde_json_like(&e)
                );
                got.push(e);
            }
            // Mong đợi: on 60, pedal xuống (1 lần dù 2 CC64), off 60, off 62; active sensing bị bỏ.
            assert_eq!(got.len(), 4, "nhận {got:?}");
            println!("OK: loopback đúng");
        }
        _ => eprintln!(
            "Cách dùng: midi_ports [monitor <id> | play <id> | loopback <id ra> <id vào>]"
        ),
    }
}

fn serde_json_like(e: &MidiInputEvent) -> String {
    match e {
        MidiInputEvent::On { midi, velocity } => format!("on   midi={midi} vel={velocity:.2}"),
        MidiInputEvent::Off { midi, velocity } => format!("off  midi={midi} vel={velocity:.2}"),
        MidiInputEvent::Pedal { down } => format!("pedal {}", if *down { "xuống" } else { "lên" }),
    }
}
