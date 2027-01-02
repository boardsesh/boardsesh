/** "42m", "1h", "1h 42m". Null for a session that took no time. */
export function sessionDuration(minutes: number | null | undefined): string | null {
  if (!minutes || minutes < 0) {
    return null;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours}h` : null, rest ? `${rest}m` : null].filter(Boolean).join(' ');
}
