/** The whole seconds a clock shows, for saying the same number out loud. */
export const clockSeconds = (seconds: number): number => Math.max(0, Math.floor(seconds + 0.001));

/** 0:07, 1:32. A video on a climb never reaches an hour. */
export function formatClock(seconds: number): string {
  const whole = clockSeconds(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** 0:07.4 */
export function formatMoment(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  return `${formatClock(Math.floor(tenths / 10))}.${tenths % 10}`;
}

/** 0:07.43. A frame lasts about three hundredths, so every step of one shows. */
export function formatFrame(seconds: number): string {
  const hundredths = Math.max(0, Math.round(seconds * 100));
  return `${formatClock(Math.floor(hundredths / 100))}.${String(hundredths % 100).padStart(2, '0')}`;
}
