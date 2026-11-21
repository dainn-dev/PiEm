// AudioWorklet thu micro: gom các khối 128 mẫu thành đoạn ~512 mẫu (~10 ms) rồi gửi sang luồng chính kèm chỉ số mẫu
// (currentFrame) của mẫu đầu đoạn, để bộ nghe (piano-core/src/listen) biết thời điểm chính xác theo đồng hồ AudioContext.
class PiemCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(2048);
    this.n = 0;
    this.start = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      if (this.n === 0) this.start = currentFrame;
      if (this.n + ch.length > this.buf.length) this.n = 0; // không xảy ra (gửi mỗi 512 mẫu), phòng hờ
      this.buf.set(ch, this.n);
      this.n += ch.length;
      if (this.n >= 512) {
        const samples = this.buf.slice(0, this.n);
        this.port.postMessage({ frame: this.start, samples }, [samples.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor('piem-capture', PiemCapture);
