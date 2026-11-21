use super::*;

const SR: f32 = 44_100.0;
/// Bộ nghe chỉ học nhiễu nền trong 0,5 s đầu: mọi nốt thử bắt đầu sau khoảng này.
const LEAD: f32 = 0.6;

/// Tiếng piano tổng hợp: bồi âm có độ không hoà âm, biên độ ~1/h, tắt dần (bồi âm cao tắt nhanh hơn), tiếng búa ngắn.
fn add_note(out: &mut [f32], midi: u8, start: f32, dur: f32, amp: f32, a4: f32) {
    let f0 = a4 * 2f32.powf((midi as f32 - 69.0) / 12.0);
    let b = 10f32.powf((-3.6 + 0.017 * (midi as f32 - 60.0)).clamp(-4.2, -2.3));
    let s0 = ((start + LEAD) * SR) as usize;
    let len = ((dur + 0.4) * SR) as usize;
    for h in 1..=14 {
        let hf = h as f32;
        let f = hf * f0 * (1.0 + b * hf * hf).sqrt();
        if f > 0.45 * SR {
            break;
        }
        // Âm trầm: bồi âm gốc yếu hơn bồi âm 2–4 (như piano thật).
        let pa = if midi < 45 && h == 1 { 0.4 } else { 1.0 } / hf;
        let decay = 1.2 + 0.25 * hf;
        for i in 0..len {
            let idx = s0 + i;
            if idx >= out.len() {
                break;
            }
            let t = i as f32 / SR;
            let attack = (t / 0.004).min(1.0);
            let release = if t > dur { (-(t - dur) * 12.0).exp() } else { 1.0 };
            out[idx] += amp * pa * attack * release * (-decay * t).exp() * (2.0 * std::f32::consts::PI * f * t).sin();
        }
    }
}

fn noise(out: &mut [f32], level: f32) {
    let mut x: u32 = 12345;
    for v in out.iter_mut() {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        *v += level * ((x as f32 / u32::MAX as f32) * 2.0 - 1.0);
    }
}

fn run(l: &mut Listener, audio: &[f32], chunk: usize) -> Vec<ListenEvent> {
    let mut out = Vec::new();
    for (i, c) in audio.chunks(chunk).enumerate() {
        out.extend(l.push(c, (i * chunk) as f64 / SR as f64));
    }
    out
}

fn ons(ev: &[ListenEvent]) -> Vec<(u8, f64)> {
    ev.iter().filter(|e| e.kind == ListenKind::On).map(|e| (e.midi, e.time)).collect()
}

fn listen(audio: &[f32]) -> Vec<(u8, f64)> {
    ons(&run(&mut Listener::new(SR), audio, 512))
}

fn buf(seconds: f32) -> Vec<f32> {
    vec![0.0; ((seconds + LEAD) * SR) as usize]
}

#[test]
fn single_note() {
    let mut a = buf(1.5);
    add_note(&mut a, 60, 0.4, 0.5, 0.3, 440.0);
    let got = listen(&a);
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!(got[0].0, 60);
    assert!((got[0].1 - (0.4 + LEAD as f64)).abs() < 0.05, "thời điểm {}", got[0].1);
}

#[test]
fn triad_without_extra_notes() {
    let mut a = buf(1.5);
    for m in [60, 64, 67] {
        add_note(&mut a, m, 0.4, 0.6, 0.2, 440.0);
    }
    let mut got: Vec<u8> = listen(&a).iter().map(|e| e.0).collect();
    got.sort();
    assert_eq!(got, vec![60, 64, 67], "{got:?}");
}

#[test]
fn octave_needs_hint_but_root_always_found() {
    let mut a = buf(1.5);
    add_note(&mut a, 60, 0.4, 0.6, 0.25, 440.0);
    add_note(&mut a, 72, 0.4, 0.6, 0.25, 440.0);
    let open: Vec<u8> = listen(&a).iter().map(|e| e.0).collect();
    assert!(open.contains(&60), "{open:?}");
    let mut l = Listener::new(SR);
    l.set_expected(&[60, 72]);
    let mut hinted: Vec<u8> = ons(&run(&mut l, &a, 512)).iter().map(|e| e.0).collect();
    hinted.sort();
    assert_eq!(hinted, vec![60, 72]);
}

#[test]
fn repeated_note_counts_twice() {
    let mut a = buf(2.0);
    add_note(&mut a, 67, 0.3, 0.35, 0.3, 440.0);
    add_note(&mut a, 67, 0.9, 0.35, 0.3, 440.0);
    let got = listen(&a);
    assert_eq!(got.iter().filter(|e| e.0 == 67).count(), 2, "{got:?}");
    assert_eq!(got.len(), 2, "{got:?}");
}

#[test]
fn bass_and_treble() {
    for m in [33u8, 40, 84, 96] {
        let mut a = buf(1.5);
        add_note(&mut a, m, 0.4, 0.6, 0.3, 440.0);
        let got = listen(&a);
        assert_eq!(got.iter().map(|e| e.0).collect::<Vec<_>>(), vec![m], "phím {m}: {got:?}");
    }
}

#[test]
fn silence_and_noise_give_nothing() {
    assert!(listen(&buf(1.5)).is_empty());
    let mut a = buf(2.0);
    noise(&mut a, 0.02);
    assert!(listen(&a).is_empty());
}

#[test]
fn notes_in_noise() {
    let mut a = buf(2.0);
    noise(&mut a, 0.01);
    add_note(&mut a, 64, 0.5, 0.5, 0.25, 440.0);
    add_note(&mut a, 71, 1.1, 0.5, 0.25, 440.0);
    let got: Vec<u8> = listen(&a).iter().map(|e| e.0).collect();
    assert_eq!(got, vec![64, 71]);
}

#[test]
fn detuned_piano_is_learned() {
    let a4 = 446.0;
    let scale = [60u8, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];
    let mut a = buf(0.6 * scale.len() as f32 + 1.0);
    for (i, &m) in scale.iter().enumerate() {
        add_note(&mut a, m, 0.4 + 0.6 * i as f32, 0.4, 0.3, a4);
    }
    let mut l = Listener::new(SR);
    let got = ons(&run(&mut l, &a, 512));
    assert_eq!(got.iter().map(|e| e.0).collect::<Vec<_>>(), scale.to_vec(), "{got:?}");
    assert!((l.a4() - a4).abs() < 2.5, "A4 ước lượng {}", l.a4());
}

#[test]
fn suppressed_app_note_is_ignored() {
    let mut a = buf(1.5);
    add_note(&mut a, 60, 0.4, 0.6, 0.3, 440.0);
    let mut l = Listener::new(SR);
    l.set_suppressed(&[60]);
    let got = ons(&run(&mut l, &a, 512));
    assert!(got.is_empty(), "{got:?}");
}

#[test]
fn quiet_expected_note_found_only_with_hint() {
    let mut a = buf(1.5);
    noise(&mut a, 0.004);
    add_note(&mut a, 65, 0.4, 0.5, 0.02, 440.0);
    let open = listen(&a);
    let mut l = Listener::new(SR);
    l.set_expected(&[65]);
    let hinted = ons(&run(&mut l, &a, 512));
    assert_eq!(hinted.iter().map(|e| e.0).collect::<Vec<_>>(), vec![65], "có gợi ý: {hinted:?}");
    assert!(open.len() <= 1, "không gợi ý: {open:?}");
}

#[test]
fn chunk_size_does_not_matter() {
    let mut a = buf(1.5);
    add_note(&mut a, 62, 0.3, 0.4, 0.3, 440.0);
    add_note(&mut a, 66, 0.8, 0.4, 0.3, 440.0);
    let x = ons(&run(&mut Listener::new(SR), &a, 128));
    let y = ons(&run(&mut Listener::new(SR), &a, 1999));
    assert_eq!(x.len(), y.len());
    for (p, q) in x.iter().zip(&y) {
        assert_eq!(p.0, q.0);
        assert!((p.1 - q.1).abs() < 1e-6);
    }
}

#[test]
#[ignore]
fn debug_e4_spectrum() {
    let mut a = buf(1.0);
    add_note(&mut a, 64, 0.3, 0.6, 0.3, 440.0);
    let mut l = Listener::new(SR);
    let n = ((0.42 + LEAD) * SR) as usize;
    l.push(&a[..n], 0.0);
    let r = &l.res[0];
    let key = &l.keys[64 - 21];
    let p = &key.partials[0];
    eprintln!("bin_hz {:.2} E4 h1 freq {:.1} lo {} hi {}", r.bin_hz, p.freq, p.lo, p.hi);
    for k in 8..24 {
        eprintln!("bin {k:2} ({:6.1} Hz): {:.2}", k as f32 * r.bin_hz, r.spec[k]);
    }
    eprintln!("contrast {:.2}", peak_contrast(&r.spec, p, r.bin_hz));
}

/// Chẩn đoán trên audio thật: LISTEN_FILE = file f32 little-endian mono 44,1 kHz (xuất từ bộ đánh giá trong trình duyệt).
#[test]
#[ignore]
fn debug_file() {
    let Ok(path) = std::env::var("LISTEN_FILE") else { return };
    let bytes = std::fs::read(path).expect("đọc file");
    let audio: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
    let mut l = Listener::new(SR);
    for e in run(&mut l, &audio, 512) {
        if e.kind == ListenKind::On {
            eprintln!("ON {} t={:.3} strength {:.2}", e.midi, e.time, e.strength);
        }
    }
}
