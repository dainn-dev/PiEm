//! Mô hình chi phí gán ngón (xem tài liệu đầu module [`super`]). Mọi khoảng cách tính bằng
//! "nửa cung vật lý" theo hướng của tay (xem [`oriented_pos`]); ngón 1 = ngón cái.

use crate::keyboard::is_black;

// ---- Hằng số thời gian (giây) ----

/// Note bắt đầu cách note đầu nhóm không quá chừng này thì tính là một hợp âm.
pub const CHORD_WINDOW: f64 = 0.030;
/// Note trước còn giữ quá thời điểm note sau bắt đầu chừng này → ngón của nó đang bận.
pub const HOLD_EPS: f64 = 0.06;
/// Nghỉ (từ lúc nhả note trước tới lúc bấm note sau) từ chừng này trở lên thì tay được nhấc
/// lên đặt lại tự do: chi phí giãn/luồn ngón được thay bằng chi phí dời tay nếu rẻ hơn.
pub const FREE_REST: f64 = 0.15;
/// Lặp lại cùng phím nhanh hơn chừng này (giữa 2 lần bấm) thì nên đổi ngón.
pub const FAST_REPEAT: f64 = 0.15;
/// Thời gian chuẩn của một lần dời tay: dời trong `URGENCY_DT` giây có hệ số gấp = 1.
pub const URGENCY_DT: f64 = 0.5;

// ---- Hằng số chi phí (điểm) ----

/// Mỗi nửa cung vượt ra ngoài khoảng thoải mái (MinComf..MaxComf) — luật Stretch của Parncutt.
pub const STRETCH: f32 = 2.0;
/// Mỗi nửa cung nằm ngoài khoảng thả lỏng (MinRel..MaxRel), cặp có ngón cái.
pub const SPAN_THUMB: f32 = 1.0;
/// Như trên, cặp không có ngón cái (Small-/Large-span của Parncutt).
pub const SPAN_OTHER: f32 = 2.0;
/// Mỗi nửa cung vượt ra ngoài khoảng chơi được (MinPrac..MaxPrac): gần như cấm.
pub const PRACTICAL: f32 = 10.0;
/// Bắt chéo 2 ngón không phải ngón cái (vd ngón 3 vắt qua ngón 4): gần như cấm.
pub const CROSS_NON_THUMB: f32 = 10.0;
/// Luồn ngón cái / vắt ngón qua ngón cái, 2 phím cùng màu.
pub const PASS_SAME_LEVEL: f32 = 3.0;
/// Luồn ngón: ngón kia trên phím đen, ngón cái xuống phím trắng (kiểu dễ nhất).
pub const PASS_FROM_BLACK: f32 = 2.0;
/// Luồn ngón: ngón kia trên phím trắng, ngón cái lên phím đen (khó).
pub const PASS_TO_BLACK: f32 = 5.0;
/// Luồn ngón: thêm mỗi nửa cung (theo cao độ, không phải vật lý) của quãng luồn — phần còn
/// lại của luật Small-span gốc (Parncutt tính theo nửa cung), giữ trọng số nhỏ để phân xử:
/// luồn qua nửa cung E→F, B→C rẻ hơn qua A→B (gam Đô trưởng tay phải: cái trên C và F).
pub const PASS_SEMITONE: f32 = 0.1;
/// Luồn ngón cái dưới ngón 2 (hoặc vắt ngón 2 qua ngón cái): tay phải dời vị trí sau mỗi 2
/// note, kém tự nhiên hơn luồn dưới ngón 3, 4.
pub const PASS_INDEX: f32 = 1.0;
/// Mỗi lần dùng ngón 4 / ngón 5 (luật Weak-finger, nhẹ hơn Parncutt để giữ thế 5 ngón).
pub const WEAK_4: f32 = 0.5;
pub const WEAK_5: f32 = 0.25;
/// Ngón 3 rồi ngón 4 liền nhau (Three-to-four).
pub const THREE_FOUR: f32 = 0.5;
/// Ngón 3 phím trắng cạnh ngón 4 phím đen (Four-on-black).
pub const FOUR_ON_BLACK: f32 = 0.5;
/// Ngón cái trên phím đen (Thumb-on-black, phần cơ bản, mỗi note).
pub const THUMB_BLACK: f32 = 1.0;
/// Thêm cho ngón cái phím đen khi note trước/sau là phím trắng.
pub const THUMB_BLACK_NEIGHBOR: f32 = 2.0;
/// Thêm cho ngón cái phím đen đi cùng ngón 5 phím trắng (bàn tay bị vặn).
pub const THUMB_BLACK_FIVE_WHITE: f32 = 2.0;
/// Cùng một ngón cho 2 phím khác nhau liền nhau, khi legato (nghỉ ≤ 0,05 s).
pub const SAME_FINGER_LEGATO: f32 = 12.0;
/// Như trên khi có nghỉ ≥ 0,5 s (nội suy tuyến tính ở giữa).
pub const SAME_FINGER_DETACHED: f32 = 2.0;
/// Cùng một ngón cho phím khác trong khi phím cũ vẫn đang giữ: gần như cấm.
pub const HELD_SAME_FINGER: f32 = 40.0;
/// Lặp lại cùng phím bằng ngón khác (khi không nhanh).
pub const REPEAT_CHANGE: f32 = 2.5;
/// Lặp lại cùng phím nhanh (< `FAST_REPEAT`) bằng cùng ngón.
pub const REPEAT_FAST_SAME: f32 = 1.0;
/// Dời tay: phần cố định.
pub const JUMP_BASE: f32 = 3.0;
/// Dời tay: mỗi nửa cung quãng dời, nhân với hệ số gấp (URGENCY_DT / thời gian có, kẹp
/// trong 0,25..4).
pub const JUMP_PER_UNIT: f32 = 0.25;
/// Quãng từ chừng này (nửa cung vật lý, ≈ quãng 6) trở lên thì coi như phải dời tay, kể cả
/// khi legato.
pub const JUMP_MIN: f32 = 8.0;
/// Hợp âm: mỗi đơn vị lệch giữa (khoảng cách phím trắng) và (hiệu số ngón) của 2 note kề nhau
/// — ưu tiên thế tay tự nhiên mỗi ngón một phím trắng (C-E-G → 1-3-5 thay vì 1-2-4).
pub const SHAPE: f32 = 0.3;

/// Một phím trắng = 12/7 nửa cung vật lý.
pub const WHITE: f32 = 12.0 / 7.0;

/// Bảng giãn ngón của Parncutt et al. (1997) cho tay phải, theo nửa cung (ở đây dùng nửa cung
/// vật lý): với cặp ngón (lo, hi), lo < hi, khoảng = vị trí note của `hi` − vị trí note của
/// `lo`: [MinPrac, MinComf, MinRel, MaxRel, MaxComf, MaxPrac]. Số âm = luồn/vắt ngón.
const SPAN: [[[f32; 6]; 5]; 5] = {
    const Z: [f32; 6] = [0.0; 6];
    let mut t = [[Z; 5]; 5];
    t[0][1] = [-5.0, -3.0, 1.0, 5.0, 8.0, 10.0];
    t[0][2] = [-4.0, -2.0, 3.0, 7.0, 10.0, 12.0];
    // MinComf -2 thay cho -1 của Parncutt: luồn ngón cái dưới ngón 4 (B→C, Bb→C) là động
    // tác chuẩn của gam, không nên đắt hơn luồn dưới ngón 3.
    t[0][3] = [-3.0, -2.0, 5.0, 9.0, 12.0, 14.0];
    t[0][4] = [-1.0, 1.0, 7.0, 10.0, 13.0, 15.0];
    t[1][2] = [1.0, 1.0, 1.0, 2.0, 3.0, 5.0];
    t[1][3] = [1.0, 1.0, 3.0, 4.0, 5.0, 7.0];
    t[1][4] = [2.0, 2.0, 5.0, 6.0, 8.0, 10.0];
    t[2][3] = [1.0, 1.0, 1.0, 2.0, 2.0, 4.0];
    t[2][4] = [1.0, 1.0, 3.0, 4.0, 5.0, 7.0];
    t[3][4] = [1.0, 1.0, 1.0, 2.0, 3.0, 5.0];
    t
};

/// Vị trí ngang của phím theo "nửa cung vật lý": phím trắng cách đều 12/7, phím đen nằm giữa
/// 2 phím trắng kề. Một quãng 8 vẫn là 12, nhưng E–F (1 nửa cung, 2 phím trắng kề) xa bằng
/// C–D, còn C–C# chỉ bằng nửa.
pub fn physical_pos(midi: u8) -> f32 {
    // Vị trí trong quãng 8 theo đơn vị phím trắng.
    const W: [f32; 12] = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0];
    let octave = f32::from(midi / 12);
    (octave * 7.0 + W[usize::from(midi % 12)]) * WHITE
}

/// Vị trí theo hướng của tay: tay phải = [`physical_pos`], tay trái lấy đối xứng (âm) để mọi
/// luật viết cho tay phải dùng được cho tay trái.
pub fn oriented_pos(midi: u8, right: bool) -> f32 {
    let p = physical_pos(midi);
    if right { p } else { -p }
}

/// Một cao độ trong nhóm onset (đã gộp các note trùng cao độ).
#[derive(Clone, Debug)]
pub struct Slot {
    pub midi: u8,
    /// [`oriented_pos`].
    pub pos: f32,
    pub black: bool,
    pub start: f64,
    pub end: f64,
    /// Ngón in sẵn (ràng buộc cứng).
    pub printed: Option<u8>,
}

impl Slot {
    pub fn new(midi: u8, right: bool, start: f64, end: f64, printed: Option<u8>) -> Self {
        Self {
            midi,
            pos: oriented_pos(midi, right),
            black: is_black(midi),
            start,
            end,
            printed,
        }
    }
}

/// Chi phí giãn cho cặp ngón `lo` < `hi` (1..5) với khoảng `x` (nửa cung vật lý, theo hướng
/// tay) từ note của `lo` (`lo_slot`) tới note của `hi` (`hi_slot`). Dùng cho cả 2 note liên
/// tiếp lẫn 2 note trong cùng hợp âm.
pub fn span_cost(lo: u8, hi: u8, x: f32, lo_slot: &Slot, hi_slot: &Slot) -> f32 {
    let [min_prac, min_comf, min_rel, max_rel, max_comf, max_prac] =
        SPAN[usize::from(lo - 1)][usize::from(hi - 1)];
    let thumb = lo == 1;
    let span_w = if thumb { SPAN_THUMB } else { SPAN_OTHER };
    // Phía "hẹp" của bảng: 2 phím kề nhau (vd A–Bb, vật lý chỉ 6/7) phải luôn chơi được bằng 2
    // ngón kề nhau, nên khoảng dương không nhỏ hơn số nửa cung thật.
    let semis = f32::from(lo_slot.midi.abs_diff(hi_slot.midi));
    let near = if x > 0.0 { x.max(semis) } else { x };
    let mut cost = 0.0;
    if near < min_comf {
        cost += STRETCH * (min_comf - near);
    }
    if x > max_comf {
        cost += STRETCH * (x - max_comf);
    }
    if near < min_prac {
        cost += PRACTICAL * (min_prac - near);
    }
    if x > max_prac {
        cost += PRACTICAL * (x - max_prac);
    }
    if x > max_rel {
        cost += span_w * (x - max_rel);
    }
    if thumb && x < 0.0 {
        // Luồn ngón cái / vắt ngón qua: thay cho luật Small-span (Parncutt phạt cả quãng từ
        // MinRel xuống, làm luồn ngón quá đắt so với dùng ngón 4–5).
        cost += if lo_slot.black == hi_slot.black {
            PASS_SAME_LEVEL
        } else if lo_slot.black {
            PASS_TO_BLACK
        } else {
            PASS_FROM_BLACK
        };
        cost += PASS_SEMITONE * semis;
        if hi == 2 {
            cost += PASS_INDEX;
        }
    } else if near < min_rel {
        cost += span_w * (min_rel - near);
    }
    if !thumb && x <= 0.0 {
        cost += CROSS_NON_THUMB;
    }
    cost
}

/// Chi phí dùng ngón `f` cho một note, không phụ thuộc note khác.
pub fn note_cost(f: u8, slot: &Slot) -> f32 {
    match f {
        1 if slot.black => THUMB_BLACK,
        4 => WEAK_4,
        5 => WEAK_5,
        _ => 0.0,
    }
}

/// Chi phí nội tại của một hợp âm (các note trong `slots` xếp theo vị trí tăng dần, `fingers`
/// tương ứng). Note đơn chỉ có [`note_cost`].
pub fn chord_cost(slots: &[Slot], fingers: &[u8]) -> f32 {
    let mut cost: f32 = slots
        .iter()
        .zip(fingers)
        .map(|(s, &f)| note_cost(f, s))
        .sum();
    for i in 0..slots.len() {
        for j in i + 1..slots.len() {
            let (a, b) = (&slots[i], &slots[j]);
            let (fa, fb) = (fingers[i], fingers[j]);
            if fa == fb {
                cost += HELD_SAME_FINGER;
                continue;
            }
            cost += if fa < fb {
                span_cost(fa, fb, b.pos - a.pos, a, b)
            } else {
                span_cost(fb, fa, a.pos - b.pos, b, a)
            };
            if (fa == 1 && a.black && fb == 5 && !b.black)
                || (fb == 1 && b.black && fa == 5 && !a.black)
            {
                cost += THUMB_BLACK_FIVE_WHITE;
            }
        }
        if i + 1 < slots.len() {
            let gap = (slots[i + 1].pos - slots[i].pos) / WHITE;
            let fdiff = f32::from(fingers[i + 1].abs_diff(fingers[i]));
            cost += SHAPE * (gap - fdiff).abs();
        }
    }
    cost
}

/// Chi phí chuyển từ note `a` (ngón `fa`) sang note `b` (ngón `fb`) của nhóm onset kế tiếp.
/// Trả về (phần mềm, phần cứng): phần mềm được lấy trung bình trên mọi cặp note của 2 hợp âm,
/// phần cứng (dùng ngón đang giữ phím khác) được cộng nguyên.
pub fn pair_cost(a: &Slot, fa: u8, b: &Slot, fb: u8) -> (f32, f32) {
    let dt = (b.start - a.start).max(0.0);
    let rest = b.start - a.end;
    let held = a.end > b.start + HOLD_EPS;

    if a.midi == b.midi {
        let fast = dt < FAST_REPEAT;
        let c = match (fa == fb, fast) {
            (true, true) => REPEAT_FAST_SAME,
            (true, false) | (false, true) => 0.0,
            (false, false) => REPEAT_CHANGE,
        };
        return (c, 0.0);
    }

    let dist = (b.pos - a.pos).abs();
    let free = !held && (rest >= FREE_REST || dist >= JUMP_MIN);
    let urgency = (URGENCY_DT / dt.max(1e-3)).clamp(0.25, 4.0) as f32;
    let jump = JUMP_BASE + JUMP_PER_UNIT * dist * urgency;

    if fa == fb {
        if held {
            return (0.0, HELD_SAME_FINGER);
        }
        let t = ((rest - 0.05) / 0.45).clamp(0.0, 1.0) as f32;
        let same = SAME_FINGER_LEGATO + (SAME_FINGER_DETACHED - SAME_FINGER_LEGATO) * t;
        return (if free { same.min(jump) } else { same }, 0.0);
    }

    let mut span = if fa < fb {
        span_cost(fa, fb, b.pos - a.pos, a, b)
    } else {
        span_cost(fb, fa, a.pos - b.pos, b, a)
    };
    if free {
        span = span.min(jump);
    }

    let mut extra = 0.0;
    if fb == 1 && b.black && !a.black {
        extra += THUMB_BLACK_NEIGHBOR;
    }
    if fa == 1 && a.black && !b.black {
        extra += THUMB_BLACK_NEIGHBOR;
    }
    if (fa == 1 && a.black && fb == 5 && !b.black) || (fb == 1 && b.black && fa == 5 && !a.black) {
        extra += THUMB_BLACK_FIVE_WHITE;
    }
    if fa == 3 && fb == 4 {
        extra += THREE_FOUR;
    }
    if (fa == 3 && !a.black && fb == 4 && b.black) || (fb == 3 && !b.black && fa == 4 && a.black) {
        extra += FOUR_ON_BLACK;
    }
    (span + extra, 0.0)
}
