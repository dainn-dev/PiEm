//! Bộ lên lịch gửi MIDI phía Rust. midir/WinMM không gửi theo giờ hẹn được, còn timer JS trong
//! WebView lệch vài–chục ms; frontend gửi trước vài chục ms kèm độ trễ mong muốn, luồng này gửi đúng
//! giờ (`thread::sleep` trên Windows dùng timer phân giải cao, lệch ~1 ms).
//! Thông điệp cùng giờ được gửi theo thứ tự đưa vào (note-off trước note-on cùng cao độ).

use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// Ngủ tối đa chừng này mỗi lần để thông điệp mới (sớm hơn) chen vào không bị trễ quá.
const MAX_SLEEP: Duration = Duration::from_millis(2);

type Item = Reverse<(Instant, u64, Vec<u8>)>;

#[derive(Default)]
struct Queue {
    heap: BinaryHeap<Item>,
    seq: u64,
    shutdown: bool,
}

struct Shared {
    queue: Mutex<Queue>,
    wake: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub struct Scheduler {
    shared: Arc<Shared>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Scheduler {
    /// Tạo luồng gửi; `send` được gọi trên luồng đó cho mỗi thông điệp tới giờ.
    pub fn spawn<F: FnMut(&[u8]) + Send + 'static>(mut send: F) -> Self {
        let shared = Arc::new(Shared {
            queue: Mutex::new(Queue::default()),
            wake: Condvar::new(),
        });
        let s = Arc::clone(&shared);
        let thread = thread::Builder::new()
            .name("midi-out-scheduler".into())
            .spawn(move || {
                let mut q = s.lock();
                loop {
                    if q.shutdown {
                        return;
                    }
                    let now = Instant::now();
                    match q.heap.peek().map(|Reverse((at, _, _))| *at) {
                        None => q = s.wake.wait(q).unwrap_or_else(PoisonError::into_inner),
                        Some(at) if at <= now => {
                            let mut due = Vec::new();
                            while q.heap.peek().is_some_and(|Reverse((at, _, _))| *at <= now) {
                                if let Some(Reverse((_, _, bytes))) = q.heap.pop() {
                                    due.push(bytes);
                                }
                            }
                            drop(q);
                            for bytes in &due {
                                send(bytes);
                            }
                            q = s.lock();
                        }
                        Some(at) => {
                            drop(q);
                            thread::sleep((at - now).min(MAX_SLEEP));
                            q = s.lock();
                        }
                    }
                }
            })
            .expect("không tạo được luồng gửi MIDI");
        Scheduler {
            shared,
            thread: Some(thread),
        }
    }

    /// Hẹn gửi `bytes` lúc `at` (quá khứ = gửi ngay, sau các thông điệp đã tới giờ).
    pub fn push(&self, at: Instant, bytes: Vec<u8>) {
        let mut q = self.shared.lock();
        q.seq += 1;
        let seq = q.seq;
        q.heap.push(Reverse((at, seq, bytes)));
        drop(q);
        self.shared.wake.notify_one();
    }

    /// Huỷ mọi thông điệp chưa gửi (khi đổi/ngắt output).
    pub fn clear(&self) {
        self.shared.lock().heap.clear();
    }
}

impl Drop for Scheduler {
    fn drop(&mut self) {
        self.shared.lock().shutdown = true;
        self.shared.wake.notify_one();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn sends_in_time_order_and_fifo_for_equal_times() {
        let (tx, rx) = mpsc::channel();
        let s = Scheduler::spawn(move |b| tx.send((Instant::now(), b.to_vec())).unwrap());
        let t0 = Instant::now();
        let at = t0 + Duration::from_millis(40);
        s.push(t0 + Duration::from_millis(60), vec![3]);
        s.push(at, vec![1]); // note-off
        s.push(at, vec![2]); // note-on cùng giờ: phải sau note-off
        s.push(t0, vec![0]);
        let got: Vec<_> = (0..4)
            .map(|_| rx.recv_timeout(Duration::from_secs(2)).unwrap())
            .collect();
        let order: Vec<u8> = got.iter().map(|(_, b)| b[0]).collect();
        assert_eq!(order, [0, 1, 2, 3]);
        // Không gửi sớm; trễ thì cho rộng tay vì máy có thể đang bận.
        assert!(got[1].0 >= at);
        assert!(
            got[1].0 < at + Duration::from_millis(30),
            "trễ {:?}",
            got[1].0 - at
        );
        assert!(got[3].0 >= t0 + Duration::from_millis(60));
    }

    #[test]
    fn clear_drops_pending() {
        let (tx, rx) = mpsc::channel();
        let s = Scheduler::spawn(move |b| tx.send(b.to_vec()).unwrap());
        s.push(Instant::now() + Duration::from_millis(80), vec![9]);
        s.clear();
        s.push(Instant::now() + Duration::from_millis(100), vec![1]);
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), vec![1]);
        assert!(rx.recv_timeout(Duration::from_millis(100)).is_err());
    }
}
