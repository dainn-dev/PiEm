//! Gộp 3 chiều khi đồng bộ: bản chung gần nhất (`base`) ↔ bản trên máy (`local`) ↔ bản máy chủ
//! (`remote`).
//!
//! - Theo **id**: bè (`parts`), nốt (từng bè), chú thích (`marks`). Theo **tick**: nhịp, tempo,
//!   hoá biểu, pedal; cường độ theo (tick, khuông). Trường đơn (tên bài, tác giả, từng thuộc tính
//!   của bè, trường lạ `extra`) gộp riêng từng trường.
//! - Một phía đổi, phía kia giữ nguyên → lấy bản đổi. Hai phía đổi giống nhau → lấy một.
//!   Cùng một phần tử bị đổi khác nhau ở hai phía → lấy phía có `modified` lớn hơn (bằng nhau:
//!   `local`) và `conflict = true`. Xoá ở một phía + sửa ở phía kia → giữ bản sửa,
//!   `conflict = true`. Hai phía cùng thêm một id với nội dung khác → như sửa khác nhau.
//! - Thứ tự: theo `local`, phần tử chỉ `remote` thêm được chèn sau phần tử đứng trước nó trong
//!   `remote`. Nốt sắp lại theo (tick, midi); các danh sách theo tick sắp theo tick.
//! - Sau khi gộp: id nốt trùng giữa các bè (nốt bị chuyển bè ở một phía và sửa ở phía kia) chỉ
//!   giữ một; nhịp không còn nằm ở đầu ô (vd một phía đổi 4/4 → 7/8, phía kia thêm nhịp ở ô sau)
//!   được bám về đầu ô gần nhất (bỏ nếu trùng tick với mốc khác); thiếu nhịp / tempo ở tick 0 thì
//!   lấy lại — các trường hợp này đều đặt `conflict`.
//! - Dấu lặp (`bars`): theo **tick**, bỏ qua id khi so, cùng ô thì gộp riêng từng loại dấu
//!   ([`merge_bars`]); sau khi gộp bám về vạch nhịp của lưới mới ([`normalized_bars`], dấu bị
//!   dịch / gộp → `conflict`).
//! - `modified` = lớn hơn của hai phía; `created`, `id`, `version`, `ppq` theo `local`.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use serde::{Deserialize, Serialize};

use super::model::{
    BarMarks, Composition, MeterChange, Part, TempoChange, measure_len, normalized_bars,
};

/// Kết quả gộp.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub merged: Composition,
    /// Có chỗ hai phía sửa khác nhau (đã tự chọn theo `modified`, người dùng nên xem lại).
    pub conflict: bool,
}

struct Ctx {
    local_wins: bool,
    conflict: bool,
}

impl Ctx {
    /// Gộp một giá trị đơn.
    fn field<T: Clone + PartialEq>(&mut self, b: &T, l: &T, r: &T) -> T {
        if l == r || r == b {
            l.clone()
        } else if l == b {
            r.clone()
        } else {
            self.conflict = true;
            if self.local_wins {
                l.clone()
            } else {
                r.clone()
            }
        }
    }

    /// Gộp danh sách theo khoá; `inner` gộp một phần tử có ở cả 3 bản (mặc định: như `field`).
    fn keyed<T, K, F, G>(&mut self, b: &[T], l: &[T], r: &[T], key: F, mut inner: G) -> Vec<T>
    where
        T: Clone + PartialEq,
        K: Eq + Hash + Clone,
        F: Fn(&T) -> K,
        G: FnMut(&mut Self, &T, &T, &T) -> T,
    {
        let bm: HashMap<K, &T> = b.iter().map(|x| (key(x), x)).collect();
        let lm: HashMap<K, &T> = l.iter().map(|x| (key(x), x)).collect();
        let rm: HashMap<K, &T> = r.iter().map(|x| (key(x), x)).collect();
        let pick = |ctx: &mut Self, k: &K, inner: &mut G| -> Option<T> {
            match (bm.get(k), lm.get(k), rm.get(k)) {
                (Some(b), Some(l), Some(r)) => Some(inner(ctx, b, l, r)),
                (Some(b), Some(l), None) => {
                    if *l == *b {
                        None
                    } else {
                        ctx.conflict = true;
                        Some((*l).clone())
                    }
                }
                (Some(b), None, Some(r)) => {
                    if *r == *b {
                        None
                    } else {
                        ctx.conflict = true;
                        Some((*r).clone())
                    }
                }
                (None, Some(l), Some(r)) => {
                    if l == r {
                        Some((*l).clone())
                    } else {
                        ctx.conflict = true;
                        Some(if ctx.local_wins {
                            (*l).clone()
                        } else {
                            (*r).clone()
                        })
                    }
                }
                (None, Some(l), None) => Some((*l).clone()),
                (None, None, Some(r)) => Some((*r).clone()),
                _ => None,
            }
        };

        let mut out: Vec<(K, T)> = Vec::with_capacity(l.len().max(r.len()));
        let mut seen: HashSet<K> = HashSet::new();
        for x in l {
            let k = key(x);
            if !seen.insert(k.clone()) {
                continue;
            }
            if let Some(v) = pick(self, &k, &mut inner) {
                out.push((k, v));
            }
        }
        // Phần tử chỉ có ở remote (thêm mới, hoặc local đã xoá mà remote sửa): chèn sau phần tử
        // gần nhất đứng trước nó trong remote mà đã có trong kết quả (không có: lên đầu).
        let kept: HashSet<K> = out.iter().map(|(k, _)| k.clone()).collect();
        let mut after: HashMap<Option<K>, Vec<T>> = HashMap::new();
        let mut anchor: Option<K> = None;
        for x in r {
            let k = key(x);
            if kept.contains(&k) {
                anchor = Some(k);
            } else if seen.insert(k.clone())
                && let Some(v) = pick(self, &k, &mut inner)
            {
                after.entry(anchor.clone()).or_default().push(v);
            }
        }
        if after.is_empty() {
            return out.into_iter().map(|(_, v)| v).collect();
        }
        let mut result: Vec<T> = after.remove(&None).unwrap_or_default();
        for (k, v) in out {
            result.push(v);
            if let Some(extra) = after.remove(&Some(k)) {
                result.extend(extra);
            }
        }
        result
    }
}

fn plain<T: Clone + PartialEq>(ctx: &mut Ctx, b: &T, l: &T, r: &T) -> T {
    ctx.field(b, l, r)
}

fn merge_part(ctx: &mut Ctx, b: &Part, l: &Part, r: &Part) -> Part {
    let mut notes = ctx.keyed(&b.notes, &l.notes, &r.notes, |n| n.id.clone(), plain);
    notes.sort_by(|x, y| {
        x.tick
            .cmp(&y.tick)
            .then(x.midi.cmp(&y.midi))
            .then(x.id.cmp(&y.id))
    });
    let pedal = merge_opt_list(ctx, &b.pedal, &l.pedal, &r.pedal, |p| p.tick);
    let dynamics = merge_opt_list(ctx, &b.dynamics, &l.dynamics, &r.dynamics, |d| {
        (d.tick, d.staff)
    });
    Part {
        id: l.id.clone(),
        name: ctx.field(&b.name, &l.name, &r.name),
        instrument: ctx.field(&b.instrument, &l.instrument, &r.instrument),
        program: ctx.field(&b.program, &l.program, &r.program),
        staves: ctx.field(&b.staves, &l.staves, &r.staves),
        clef: ctx.field(&b.clef, &l.clef, &r.clef),
        transpose: ctx.field(&b.transpose, &l.transpose, &r.transpose),
        volume: ctx.field(&b.volume, &l.volume, &r.volume),
        pan: ctx.field(&b.pan, &l.pan, &r.pan),
        muted: ctx.field(&b.muted, &l.muted, &r.muted),
        solo: ctx.field(&b.solo, &l.solo, &r.solo),
        notes,
        pedal,
        dynamics,
        extra: ctx.field(&b.extra, &l.extra, &r.extra),
    }
}

/// Gộp danh sách tuỳ chọn có `tick` (pedal, cường độ). `None` coi như rỗng; kết quả `None` khi
/// cả hai phía đều `None`.
fn merge_opt_list<T, K, F>(
    ctx: &mut Ctx,
    b: &Option<Vec<T>>,
    l: &Option<Vec<T>>,
    r: &Option<Vec<T>>,
    key: F,
) -> Option<Vec<T>>
where
    T: Clone + PartialEq,
    K: Eq + Hash + Clone + Ord,
    F: Fn(&T) -> K + Copy,
{
    if l.is_none() && r.is_none() {
        return None;
    }
    let empty = Vec::new();
    let get = |x: &Option<Vec<T>>| -> Vec<T> { x.clone().unwrap_or_else(|| empty.clone()) };
    let mut v = ctx.keyed(&get(b), &get(l), &get(r), key, plain);
    v.sort_by_key(|x| key(x));
    Some(v)
}

/// Gộp dấu lặp theo tick (mỗi ô một phần tử). Id không tính khi so (hai phía thêm cùng dấu ở cùng
/// ô với id khác nhau là giống nhau); cùng ô có ở cả 3 bản thì gộp riêng từng loại dấu. Id của
/// kết quả lấy theo local → remote → base ở cùng tick.
fn merge_bars(
    ctx: &mut Ctx,
    base: &Composition,
    local: &Composition,
    remote: &Composition,
) -> Vec<BarMarks> {
    if base.bars.is_empty() && local.bars.is_empty() && remote.bars.is_empty() {
        return Vec::new();
    }
    let strip = |c: &Composition| -> Vec<BarMarks> {
        c.bars
            .iter()
            .map(|b| BarMarks {
                id: String::new(),
                ..b.clone()
            })
            .collect()
    };
    let mut bars = ctx.keyed(
        &strip(base),
        &strip(local),
        &strip(remote),
        |b| b.tick,
        |ctx, b, l, r| BarMarks {
            id: String::new(),
            tick: l.tick,
            repeat_start: ctx.field(&b.repeat_start, &l.repeat_start, &r.repeat_start),
            repeat_end: ctx.field(&b.repeat_end, &l.repeat_end, &r.repeat_end),
            ending: ctx.field(&b.ending, &l.ending, &r.ending),
            ending_stop: ctx.field(&b.ending_stop, &l.ending_stop, &r.ending_stop),
            segno: ctx.field(&b.segno, &l.segno, &r.segno),
            coda: ctx.field(&b.coda, &l.coda, &r.coda),
            jump: ctx.field(&b.jump, &l.jump, &r.jump),
            to_coda: ctx.field(&b.to_coda, &l.to_coda, &r.to_coda),
            fine: ctx.field(&b.fine, &l.fine, &r.fine),
        },
    );
    bars.sort_by_key(|b| b.tick);
    let mut used: HashSet<String> = HashSet::new();
    for b in bars.iter_mut() {
        let id = [local, remote, base]
            .iter()
            .find_map(|c| c.bars.iter().find(|x| x.tick == b.tick && !x.id.is_empty()))
            .map(|x| x.id.clone())
            .filter(|id| !used.contains(id))
            .unwrap_or_else(|| format!("b{}", b.tick));
        used.insert(id.clone());
        b.id = id;
    }
    bars
}

/// Gộp 3 chiều (xem mô tả module).
pub fn merge3(base: &Composition, local: &Composition, remote: &Composition) -> MergeResult {
    let mut ctx = Ctx {
        local_wins: local.modified >= remote.modified,
        conflict: false,
    };

    let mut parts = ctx.keyed(
        &base.parts,
        &local.parts,
        &remote.parts,
        |p| p.id.clone(),
        merge_part,
    );
    // Id nốt trùng giữa các bè: giữ lần xuất hiện đầu.
    let mut note_ids: HashSet<String> = HashSet::new();
    for p in parts.iter_mut() {
        let before = p.notes.len();
        p.notes.retain(|n| note_ids.insert(n.id.clone()));
        if p.notes.len() != before {
            ctx.conflict = true;
        }
    }

    let mut marks = ctx.keyed(
        &base.marks,
        &local.marks,
        &remote.marks,
        |m| m.id.clone(),
        plain,
    );
    marks.sort_by_key(|m| m.tick);

    let mut tempos = ctx.keyed(
        &base.tempos,
        &local.tempos,
        &remote.tempos,
        |t| t.tick,
        plain,
    );
    tempos.sort_by_key(|t| t.tick);
    if tempos.first().is_none_or(|t| t.tick != 0) {
        ctx.conflict = true;
        let first = [local, remote, base]
            .iter()
            .find_map(|c| c.tempos.iter().find(|t| t.tick == 0).copied())
            .unwrap_or(TempoChange {
                tick: 0,
                bpm: 120.0,
            });
        tempos.insert(0, first);
    }

    let mut keys = ctx.keyed(&base.keys, &local.keys, &remote.keys, |k| k.tick, plain);
    keys.sort_by_key(|k| k.tick);

    let mut meters = ctx.keyed(
        &base.meters,
        &local.meters,
        &remote.meters,
        |m| m.tick,
        plain,
    );
    meters.sort_by_key(|m| m.tick);
    if meters.first().is_none_or(|m| m.tick != 0) {
        ctx.conflict = true;
        let first = [local, remote, base]
            .iter()
            .find_map(|c| c.meters.iter().find(|m| m.tick == 0).copied())
            .unwrap_or(MeterChange {
                tick: 0,
                beats: 4,
                beat_type: 4,
            });
        meters.insert(0, first);
    }
    // Nhịp không nằm ở đầu ô (vd một phía đổi 4/4 → 7/8, phía kia có mốc nhịp ở ô sau): bám về đầu ô gần nhất của
    // lưới mới — không bỏ mốc nhịp của người dùng, chỉ dịch tối đa một ô (trùng tick đã có thì bỏ).
    let mut fixed: Vec<MeterChange> = Vec::with_capacity(meters.len());
    for m in meters {
        let mut m = m;
        if let Some(p) = fixed.last() {
            let len = measure_len(p.beats, p.beat_type);
            if (m.tick - p.tick) % len != 0 {
                ctx.conflict = true;
                let k = ((m.tick - p.tick) + len / 2) / len;
                m.tick = p.tick + k.max(1) * len;
                if fixed.iter().any(|x| x.tick == m.tick) {
                    continue;
                }
            }
        }
        fixed.push(m);
    }

    let bars = merge_bars(&mut ctx, base, local, remote);

    let title = ctx.field(&base.title, &local.title, &remote.title);
    let composer = ctx.field(&base.composer, &local.composer, &remote.composer);
    let extra = ctx.field(&base.extra, &local.extra, &remote.extra);

    let mut merged = Composition {
        version: local.version,
        id: local.id.clone(),
        title,
        composer,
        created: local.created,
        modified: local.modified.max(remote.modified),
        ppq: local.ppq,
        meters: fixed,
        tempos,
        keys,
        parts,
        marks,
        bars,
        extra,
    };
    // Dấu lặp lệch vạch nhịp của lưới mới (vd một phía đổi nhịp) → bám về vạch gần nhất.
    let snapped = normalized_bars(&merged);
    if snapped != merged.bars {
        ctx.conflict = true;
        merged.bars = snapped;
    }
    MergeResult {
        merged,
        conflict: ctx.conflict,
    }
}
