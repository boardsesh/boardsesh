/** 0:07, 1:32. A video on a climb never reaches an hour. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds + 0.001));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
