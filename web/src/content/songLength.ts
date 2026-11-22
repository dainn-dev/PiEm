/** Số ô nhịp và thời lượng (giây, ở đúng tốc độ) của một bài từ bè tay phải. `tempo` là BPM nốt đen. */
export function songLengthOf(rh: string, meter: [number, number], tempo: number): { bars: number; seconds: number } {
  const bars = rh.split('|').filter((b) => b.trim()).length;
  const quarters = (meter[0] * 4) / meter[1];
  return { bars, seconds: Math.round((bars * quarters * 60) / tempo) };
}
