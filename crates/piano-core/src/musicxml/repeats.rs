//! Mở dấu lặp thành thứ tự phát các ô nhịp.
//!
//! - Lặp `forward`/`backward` (thuộc tính `times`, mặc định 2; lặp không có dấu mở thì quay
//!   về đầu bài hoặc sau dấu lặp đóng trước đó).
//! - Khung volta (`<ending number="1, 2">`): lượt `n` chỉ chơi khung có số `n`; số lần lặp
//!   của dấu lặp nằm trong khung = số khung lớn nhất của nhóm khung liền nhau (nếu không ghi `times`).
//! - D.C. / D.S. (`<sound dacapo="yes">`, `dalsegno`/`segno`), To Coda (`tocoda`/`coda`),
//!   Fine (`fine`): nhảy ở cuối ô nhịp chứa chỉ dẫn, chỉ một lần; sau khi nhảy không lặp lại
//!   các dấu lặp và chỉ chơi khung volta cuối của mỗi nhóm (cách chơi thông thường).

/// Dấu lặp / chỉ dẫn nhảy của một ô nhịp.
#[derive(Default, Clone, Debug, PartialEq)]
pub(crate) struct Marks {
    pub forward: bool,
    /// `Some(times)` nếu có dấu lặp đóng; `times` = `None` nếu không ghi.
    pub backward: Option<Option<u32>>,
    /// Khung volta bắt đầu ở ô này.
    pub ending_start: Option<Vec<u32>>,
    /// Khung volta kết thúc ở ô này (`stop` hoặc `discontinue`).
    pub ending_stop: bool,
    pub segno: Option<String>,
    pub coda: Option<String>,
    pub dacapo: bool,
    pub dalsegno: Option<String>,
    pub tocoda: Option<String>,
    pub fine: bool,
}

struct Block {
    start: usize,
    end: usize,
    numbers: Vec<u32>,
    group_max: u32,
    group_last: bool,
}

fn blocks(marks: &[Marks]) -> Vec<Block> {
    let n = marks.len();
    let mut out: Vec<Block> = Vec::new();
    let mut i = 0;
    while i < n {
        let Some(numbers) = &marks[i].ending_start else {
            i += 1;
            continue;
        };
        // Khung kết thúc ở dấu stop/discontinue, ở dấu lặp đóng, hoặc trước khung kế tiếp.
        let mut end = i;
        while !(marks[end].ending_stop
            || marks[end].backward.is_some()
            || end + 1 >= n
            || marks[end + 1].ending_start.is_some())
        {
            end += 1;
        }
        out.push(Block {
            start: i,
            end,
            numbers: numbers.clone(),
            group_max: 0,
            group_last: true,
        });
        i = end + 1;
    }
    // Nhóm các khung liền nhau.
    let mut g = 0;
    while g < out.len() {
        let mut h = g;
        while h + 1 < out.len() && out[h + 1].start == out[h].end + 1 {
            h += 1;
        }
        let max = out[g..=h]
            .iter()
            .flat_map(|b| b.numbers.iter().copied())
            .max()
            .unwrap_or(1);
        for (j, b) in out[g..=h].iter_mut().enumerate() {
            b.group_max = max;
            b.group_last = g + j == h;
        }
        g = h + 1;
    }
    out
}

/// Các khung volta (ô đầu, ô cuối) — cùng cách xác định ô cuối khung như khi mở dấu lặp (dùng
/// khi ghi `<ending type="stop">`).
pub(crate) fn volta_spans(marks: &[Marks]) -> Vec<(usize, usize)> {
    blocks(marks).iter().map(|b| (b.start, b.end)).collect()
}

/// Số lượt thực của từng dấu lặp đóng (`times` không ghi thì suy ra như [`expand`]: số khung
/// lớn nhất của nhóm khung chứa ô, tối thiểu 2). `None` ở ô không có dấu lặp đóng.
pub(crate) fn backward_times(marks: &[Marks]) -> Vec<Option<u32>> {
    let blocks = blocks(marks);
    marks
        .iter()
        .enumerate()
        .map(|(i, m)| {
            m.backward.map(|t| {
                t.unwrap_or_else(|| {
                    blocks
                        .iter()
                        .find(|b| b.start <= i && i <= b.end)
                        .map_or(2, |b| b.group_max.max(2))
                })
            })
        })
        .collect()
}

/// Kết quả mở dấu lặp.
pub(crate) struct Expansion {
    /// Chỉ số ô nhịp (trong bản nhạc) theo thứ tự phát.
    pub order: Vec<usize>,
    /// Vấn đề gặp phải (tiếng Việt), kèm ô nhịp liên quan.
    pub problems: Vec<(String, Option<usize>)>,
}

pub(crate) fn expand(marks: &[Marks]) -> Expansion {
    let n = marks.len();
    let blocks = blocks(marks);
    let block_at = |i: usize| blocks.iter().position(|b| b.start == i);
    let block_containing = |i: usize| blocks.iter().find(|b| b.start <= i && i <= b.end);
    let block_ending_at = |i: usize| blocks.iter().find(|b| b.end == i);

    let mut order = Vec::new();
    let mut problems = Vec::new();
    let limit = 16 * n + 64;
    let (mut i, mut repeat_start, mut pass) = (0usize, 0usize, 1u32);
    let mut jumped_back = false; // vừa quay lại theo dấu lặp đóng
    let mut after_jump = false; // đã nhảy D.C./D.S.

    while i < n {
        if order.len() >= limit {
            problems.push((
                "Dấu lặp lại tạo vòng lặp vô hạn; đã dừng mở dấu lặp".into(),
                Some(i),
            ));
            break;
        }
        let m = &marks[i];
        if m.forward && !jumped_back {
            repeat_start = i;
            pass = 1;
        }
        jumped_back = false;

        if let Some(b) = block_at(i).map(|b| &blocks[b]) {
            let play = if after_jump {
                b.group_last
            } else {
                b.numbers.contains(&pass)
            };
            if !play {
                if b.group_last {
                    pass = 1;
                    repeat_start = b.end + 1;
                }
                i = b.end + 1;
                continue;
            }
        }
        order.push(i);

        if let Some(times) = m.backward {
            if !after_jump {
                let times =
                    times.unwrap_or_else(|| block_containing(i).map_or(2, |b| b.group_max.max(2)));
                if pass < times {
                    pass += 1;
                    i = repeat_start;
                    jumped_back = true;
                    continue;
                }
            }
            pass = 1;
            repeat_start = i + 1;
        } else if block_ending_at(i).is_some_and(|b| b.group_last) {
            pass = 1;
            repeat_start = i + 1;
        }

        if !after_jump {
            if m.dacapo {
                after_jump = true;
                (i, pass, repeat_start) = (0, 1, 0);
                continue;
            }
            if let Some(id) = &m.dalsegno {
                let target = marks
                    .iter()
                    .position(|x| x.segno.as_deref() == Some(id.as_str()))
                    .or_else(|| marks.iter().position(|x| x.segno.is_some()));
                match target {
                    Some(t) => {
                        after_jump = true;
                        (i, pass, repeat_start) = (t, 1, t);
                        continue;
                    }
                    None => problems.push((
                        "Có D.S. nhưng không tìm thấy dấu segno; bỏ qua".into(),
                        Some(i),
                    )),
                }
            }
        } else {
            if m.fine {
                break;
            }
            if let Some(id) = &m.tocoda {
                let target = marks
                    .iter()
                    .position(|x| x.coda.as_deref() == Some(id.as_str()))
                    .or_else(|| (i + 1..n).find(|&k| marks[k].coda.is_some()));
                match target {
                    Some(t) if t > i => {
                        i = t;
                        continue;
                    }
                    _ => problems.push((
                        "Có To Coda nhưng không tìm thấy dấu coda phía sau; bỏ qua".into(),
                        Some(i),
                    )),
                }
            }
        }
        i += 1;
    }
    Expansion { order, problems }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marks(n: usize) -> Vec<Marks> {
        vec![Marks::default(); n]
    }

    #[test]
    fn plain_and_simple_repeat() {
        assert_eq!(expand(&marks(3)).order, vec![0, 1, 2]);
        let mut m = marks(4);
        m[1].forward = true;
        m[2].backward = Some(None);
        assert_eq!(expand(&m).order, vec![0, 1, 2, 1, 2, 3]);
        // Lặp không có dấu mở: quay về đầu; times = 3.
        let mut m = marks(3);
        m[1].backward = Some(Some(3));
        assert_eq!(expand(&m).order, vec![0, 1, 0, 1, 0, 1, 2]);
    }

    #[test]
    fn two_consecutive_repeats_without_forward() {
        let mut m = marks(4);
        m[0].backward = Some(None);
        m[2].backward = Some(None);
        assert_eq!(expand(&m).order, vec![0, 0, 1, 2, 1, 2, 3]);
    }

    #[test]
    fn volta_endings() {
        // 0 |: 1 2 |1. 3 :|2. 4 | 5
        let mut m = marks(6);
        m[1].forward = true;
        m[3].ending_start = Some(vec![1]);
        m[3].ending_stop = true;
        m[3].backward = Some(None);
        m[4].ending_start = Some(vec![2]);
        m[4].ending_stop = true;
        assert_eq!(expand(&m).order, vec![0, 1, 2, 3, 1, 2, 4, 5]);
    }

    #[test]
    fn volta_one_two_then_three_multi_measure() {
        // |: 0 |1.2. 1 2 :|3. 3 | 4
        let mut m = marks(5);
        m[0].forward = true;
        m[1].ending_start = Some(vec![1, 2]);
        m[2].ending_stop = true;
        m[2].backward = Some(None);
        m[3].ending_start = Some(vec![3]);
        m[3].ending_stop = true;
        assert_eq!(expand(&m).order, vec![0, 1, 2, 0, 1, 2, 0, 3, 4]);
    }

    #[test]
    fn da_capo_al_fine_skips_repeats() {
        // |: 0 1 :| 2(fine) 3 (D.C.)
        let mut m = marks(4);
        m[1].backward = Some(None);
        m[2].fine = true;
        m[3].dacapo = true;
        assert_eq!(expand(&m).order, vec![0, 1, 0, 1, 2, 3, 0, 1, 2]);
    }

    #[test]
    fn dal_segno_al_coda() {
        // 0 1(segno) 2(to coda) 3(D.S.) 4(coda) 5
        let mut m = marks(6);
        m[1].segno = Some("s".into());
        m[2].tocoda = Some("c".into());
        m[3].dalsegno = Some("s".into());
        m[4].coda = Some("c".into());
        assert_eq!(expand(&m).order, vec![0, 1, 2, 3, 1, 2, 4, 5]);
    }

    #[test]
    fn missing_segno_is_reported() {
        let mut m = marks(2);
        m[1].dalsegno = Some("x".into());
        let e = expand(&m);
        assert_eq!(e.order, vec![0, 1]);
        assert_eq!(e.problems.len(), 1);
    }
}
