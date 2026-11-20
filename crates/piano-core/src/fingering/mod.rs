//! Gán ngón tự động cho bản nhạc (ngón 1 = ngón cái … 5 = ngón út).
//!
//! # Cách làm
//!
//! Mỗi tay xử lý riêng (theo `SongNote::hand`). Note của một tay được gom thành **nhóm onset**:
//! các note bắt đầu cách note đầu nhóm ≤ [`CHORD_WINDOW`] (30 ms) là một hợp âm; note trùng
//! cao độ trong nhóm dùng chung một ngón; nhóm > 5 cao độ bị cắt thành các nhóm ≤ 5 theo cao
//! độ. **Trạng thái** của một nhóm k note = cách gán k ngón khác nhau, có thứ tự theo cao độ
//! (tay phải: note thấp → số ngón nhỏ; tay trái ngược lại), nên có C(5, k) ≤ 10 trạng thái.
//! Ngón in sẵn trên bản nhạc (MusicXML) là **ràng buộc cứng**: chỉ giữ các trạng thái khớp
//! với chúng (nếu ngón in mâu thuẫn với thứ tự thì cho phép mọi hoán vị, cùng lắm giữ nguyên
//! ngón in và gán phần còn lại). Viterbi (quy hoạch động) tìm dãy trạng thái có tổng chi phí
//! nhỏ nhất: O(n · S²) với S ≤ 10, chi phí giữa 2 nhóm tính sẵn thành bảng 5×5 cho mỗi cặp
//! note nên rất nhanh (~2000 note < vài ms ở bản release).
//!
//! # Mô hình chi phí (xem hằng số trong [`cost`])
//!
//! Dựa trên luật của Parncutt, Sloboda, Clarke, Raekallio & Desain (1997), "An ergonomic
//! model of keyboard fingering for melodic fragments" (Music Perception 14(4)), mở rộng cho
//! hợp âm theo tinh thần của Hart, Bosch & Tsai (2000) ("Finding optimal piano fingerings",
//! UMAP Journal 21(2), quy hoạch động) và PianoPlayer (Musco, 2019). Khác biệt chính:
//!
//! - **Khoảng cách vật lý**: thay vì số nửa cung, dùng vị trí phím thật (phím trắng cách đều
//!   12/7 "nửa cung", phím đen ở giữa) nên E–F dài bằng C–D. Bảng giãn ngón của Parncutt
//!   (MinPrac/MinComf/MinRel/MaxRel/MaxComf/MaxPrac cho từng cặp ngón) áp lên khoảng này;
//!   riêng phía "hẹp" lấy max(vật lý, số nửa cung) để 2 phím kề nhau (A–Bb, vật lý 6/7) luôn
//!   chơi được bằng 2 ngón kề. Sửa bảng: cặp 1-4 MinComf −2 (Parncutt: −1) để luồn ngón cái
//!   dưới ngón 4 (B→C, Bb→C) không đắt hơn dưới ngón 3.
//! - **Giãn** ([`cost::STRETCH`] 2/nửa cung ngoài khoảng thoải mái), **khoảng hẹp/rộng**
//!   ([`cost::SPAN_THUMB`] 1, [`cost::SPAN_OTHER`] 2 mỗi nửa cung ngoài khoảng thả lỏng),
//!   **vượt khả năng** ([`cost::PRACTICAL`] 10/nửa cung).
//! - **Luồn ngón cái / vắt ngón** (khoảng âm của cặp có ngón cái) có giá cố định thay cho
//!   luật Small-span (vốn làm luồn ngón đắt hơn dùng ngón 4–5 quá nhiều):
//!   [`cost::PASS_SAME_LEVEL`] 3 (cùng màu phím), [`cost::PASS_FROM_BLACK`] 2 (ngón kia ở
//!   phím đen), [`cost::PASS_TO_BLACK`] 5 (ngón cái lên phím đen); +[`cost::PASS_INDEX`] 1
//!   nếu luồn với ngón 2; +[`cost::PASS_SEMITONE`] 0,1 mỗi nửa cung (phân xử: gam Đô trưởng
//!   tay phải ra cái trên C và F). Bắt chéo 2 ngón không phải ngón cái:
//!   [`cost::CROSS_NON_THUMB`] 10 + phạt vượt khả năng.
//! - **Ngón yếu**: ngón 4 = 0,5, ngón 5 = 0,25 mỗi lần; 3→4 liền nhau +0,5; ngón 3 phím
//!   trắng cạnh ngón 4 phím đen +0,5 (nhẹ hơn Parncutt để giữ thế 5 ngón: Ode to Joy ra
//!   3 3 4 5 5 4 3 2 1 thay vì luồn ngón).
//! - **Ngón cái phím đen**: +1 mỗi note, +2 nếu note trước/sau là phím trắng, +2 nếu đi cùng
//!   ngón 5 phím trắng (liền nhau hoặc trong cùng hợp âm).
//! - **Cùng ngón, khác phím** liền nhau: 12 khi legato (nghỉ ≤ 0,05 s) giảm dần về 2 khi nghỉ
//!   ≥ 0,5 s; 40 nếu phím trước còn đang giữ. Lặp cùng phím: đổi ngón +2,5 (chậm), giữ ngón
//!   +1 (nhanh, < 0,15 s).
//! - **Dời tay**: khi có nghỉ ≥ 0,15 s hoặc quãng ≥ 8 nửa cung vật lý (≈ quãng 6) và phím
//!   trước không còn giữ, chi phí giãn/luồn được thay bằng
//!   `min(giãn, 3 + 0,25 · quãng · gấp)` với `gấp = clamp(0,5 s / thời gian giữa 2 onset,
//!   0,25, 4)` — nhảy xa giữa 2 câu nhạc mà có thời gian thì rẻ.
//! - **Hợp âm**: mọi cặp note trong hợp âm dùng cùng bảng giãn; thêm [`cost::SHAPE`] 0,3 cho
//!   mỗi đơn vị lệch giữa khoảng cách (tính bằng phím trắng) và hiệu số ngón của 2 note kề
//!   nhau (thế tay tự nhiên: C-E-G → 1-3-5). Chuyển giữa 2 nhóm có nhiều note: lấy trung bình
//!   chi phí trên mọi cặp (note nhóm trước, note nhóm sau).
//!
//! Giới hạn: Viterbi bậc 1 (chỉ nhìn nhóm liền trước) nên không có các luật 3 note của
//! Parncutt (Position-change-count, Three-four-five); note giữ lâu từ các nhóm xa hơn không
//! được tính là đang chiếm ngón; không có thay ngón trên phím đang giữ.
//!
//! Hướng phát triển: học tham số từ dữ liệu ngón thật — PIG dataset (Nakamura, Saito & Yoshii
//! 2020, "Statistical learning and estimation of piano fingering", Information Sciences 517),
//! mô hình HMM/bậc cao hơn của họ, hoặc so khớp với ngón in của MusicXML.

pub mod cost;
#[cfg(test)]
mod tests;

pub use cost::CHORD_WINDOW;
use cost::{Slot, chord_cost, pair_cost};

use crate::song::{Hand, Song, SongNote};

/// Số note tối đa của một nhóm (một tay có 5 ngón).
const MAX_CHORD: usize = 5;

/// Gán ngón cho mọi note của `song` chưa có ngón hợp lệ (1..5); giữ nguyên ngón đã có (ngón
/// in trên bản nhạc) và dùng chúng làm ràng buộc. Thứ tự note không đổi.
pub fn assign_fingering(song: &mut Song) {
    assign_fingering_notes(&mut song.notes);
}

/// Như [`assign_fingering`] nhưng chỉ trên danh sách note.
pub fn assign_fingering_notes(notes: &mut [SongNote]) {
    for hand in [Hand::L, Hand::R] {
        for (i, f) in finger_hand(notes, hand) {
            if !valid(notes[i].finger) {
                notes[i].finger = Some(f);
            }
        }
    }
}

fn valid(finger: Option<u8>) -> bool {
    matches!(finger, Some(1..=5))
}

/// Một nhóm onset của một tay.
struct Group {
    /// Theo vị trí (hướng tay) tăng dần.
    slots: Vec<Slot>,
    /// (chỉ số note trong bài, chỉ số slot).
    members: Vec<(usize, usize)>,
    /// Ngón cho từng slot.
    states: Vec<[u8; MAX_CHORD]>,
    /// [`chord_cost`] của từng trạng thái.
    unary: Vec<f32>,
}

/// Gán ngón cho các note của một tay: trả về (chỉ số note, ngón).
fn finger_hand(notes: &[SongNote], hand: Hand) -> Vec<(usize, u8)> {
    let groups = build_groups(notes, hand);
    if groups.is_empty() {
        return Vec::new();
    }

    // Viterbi.
    let mut cost = groups[0].unary.clone();
    let mut back: Vec<Vec<u16>> = Vec::with_capacity(groups.len());
    back.push(Vec::new());
    let mut table: Vec<[[f32; 5]; 5]> = Vec::new();
    for w in groups.windows(2) {
        let (prev, cur) = (&w[0], &w[1]);
        transition_table(prev, cur, &mut table);
        let kb = cur.slots.len();
        let mut next = Vec::with_capacity(cur.states.len());
        let mut ptr = Vec::with_capacity(cur.states.len());
        for (sb, fb) in cur.states.iter().enumerate() {
            let mut best = f32::INFINITY;
            let mut arg = 0usize;
            for (sa, fa) in prev.states.iter().enumerate() {
                let mut c = cost[sa];
                for (i, &fi) in fa[..prev.slots.len()].iter().enumerate() {
                    let row = &table[i * kb..(i + 1) * kb];
                    for (j, &fj) in fb[..kb].iter().enumerate() {
                        c += row[j][usize::from(fi - 1)][usize::from(fj - 1)];
                    }
                }
                if c < best {
                    best = c;
                    arg = sa;
                }
            }
            next.push(best + cur.unary[sb]);
            ptr.push(arg as u16);
        }
        cost = next;
        back.push(ptr);
    }

    // Truy vết.
    let mut s = (0..cost.len())
        .min_by(|&a, &b| cost[a].total_cmp(&cost[b]))
        .unwrap_or(0);
    let mut out = Vec::with_capacity(notes.len());
    for g in (0..groups.len()).rev() {
        let group = &groups[g];
        let fingers = &group.states[s];
        out.extend(group.members.iter().map(|&(n, slot)| (n, fingers[slot])));
        if g > 0 {
            s = usize::from(back[g][s]);
        }
    }
    out
}

/// `table[i * kb + j][fa - 1][fb - 1]` = chi phí của cặp (slot i của `a` với ngón fa, slot j
/// của `b` với ngón fb): phần mềm chia cho số cặp, phần cứng giữ nguyên.
fn transition_table(a: &Group, b: &Group, table: &mut Vec<[[f32; 5]; 5]>) {
    let (ka, kb) = (a.slots.len(), b.slots.len());
    let norm = 1.0 / (ka * kb) as f32;
    table.clear();
    for sa in &a.slots {
        for sb in &b.slots {
            let mut t = [[0.0f32; 5]; 5];
            for (fa, row) in (1..=5u8).zip(t.iter_mut()) {
                for (fb, cell) in (1..=5u8).zip(row.iter_mut()) {
                    let (soft, hard) = pair_cost(sa, fa, sb, fb);
                    *cell = soft * norm + hard;
                }
            }
            table.push(t);
        }
    }
}

fn build_groups(notes: &[SongNote], hand: Hand) -> Vec<Group> {
    let right = hand == Hand::R;
    let mut idx: Vec<usize> = (0..notes.len())
        .filter(|&i| notes[i].hand == hand)
        .collect();
    idx.sort_by(|&a, &b| {
        notes[a]
            .start
            .total_cmp(&notes[b].start)
            .then(notes[a].midi.cmp(&notes[b].midi))
    });

    let mut groups = Vec::new();
    let mut i = 0;
    while i < idx.len() {
        let t0 = notes[idx[i]].start;
        let mut j = i;
        while j < idx.len() && notes[idx[j]].start - t0 <= CHORD_WINDOW {
            j += 1;
        }
        push_groups(notes, &idx[i..j], right, &mut groups);
        i = j;
    }
    groups
}

/// Tạo nhóm từ các note cùng onset `members` (cắt thành nhiều nhóm nếu > 5 cao độ).
fn push_groups(notes: &[SongNote], members: &[usize], right: bool, out: &mut Vec<Group>) {
    // Gộp note trùng cao độ.
    let mut slots: Vec<Slot> = Vec::new();
    for &n in members {
        let note = &notes[n];
        let printed = note.finger.filter(|f| (1..=5).contains(f));
        match slots.iter_mut().find(|s| s.midi == note.midi) {
            Some(s) => {
                s.start = s.start.min(note.start);
                s.end = s.end.max(note.end);
                s.printed = s.printed.or(printed);
            }
            None => slots.push(Slot::new(note.midi, right, note.start, note.end, printed)),
        }
    }
    slots.sort_by(|a, b| a.pos.total_cmp(&b.pos));

    for chunk in slots.chunks(MAX_CHORD) {
        let members = members
            .iter()
            .filter_map(|&n| {
                let slot = chunk.iter().position(|s| s.midi == notes[n].midi)?;
                Some((n, slot))
            })
            .collect();
        let states = states_for(chunk);
        let unary = states
            .iter()
            .map(|s| chord_cost(chunk, &s[..chunk.len()]))
            .collect();
        out.push(Group {
            slots: chunk.to_vec(),
            members,
            states,
            unary,
        });
    }
}

/// Các cách gán ngón hợp lệ cho một nhóm (xem tài liệu đầu module).
fn states_for(slots: &[Slot]) -> Vec<[u8; MAX_CHORD]> {
    let fits = |s: &[u8; MAX_CHORD]| {
        slots
            .iter()
            .zip(s)
            .all(|(slot, &f)| slot.printed.is_none_or(|p| p == f))
    };
    for ordered in [true, false] {
        let mut out = Vec::new();
        enumerate(slots.len(), ordered, &mut [0; MAX_CHORD], 0, 0, &mut out);
        out.retain(fits);
        if !out.is_empty() {
            return out;
        }
    }
    // Ngón in mâu thuẫn nhau (vd 2 note cùng ngón): giữ ngón in, note còn lại lấy ngón chưa
    // dùng theo thứ tự.
    let mut state = [0u8; MAX_CHORD];
    let mut used = [false; 6];
    for (k, slot) in slots.iter().enumerate() {
        if let Some(p) = slot.printed {
            state[k] = p;
            used[usize::from(p)] = true;
        }
    }
    let mut free = (1..=5u8).filter(|&f| !used[usize::from(f)]).cycle();
    for (k, slot) in slots.iter().enumerate() {
        if slot.printed.is_none() {
            state[k] = free.next().unwrap_or(1);
        }
    }
    vec![state]
}

/// Liệt kê mọi dãy `k` ngón khác nhau (tăng dần nếu `ordered`).
fn enumerate(
    k: usize,
    ordered: bool,
    cur: &mut [u8; MAX_CHORD],
    depth: usize,
    used: u8,
    out: &mut Vec<[u8; MAX_CHORD]>,
) {
    if depth == k {
        out.push(*cur);
        return;
    }
    let from = if ordered && depth > 0 {
        cur[depth - 1] + 1
    } else {
        1
    };
    for f in from..=5u8 {
        if used & (1 << f) == 0 {
            cur[depth] = f;
            enumerate(k, ordered, cur, depth + 1, used | (1 << f), out);
        }
    }
    cur[depth] = 0;
}
