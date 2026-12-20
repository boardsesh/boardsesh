export function formatDurationMinutes(
  minutes: number | null | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!minutes || minutes <= 0) {
    return '';
  }
  if (minutes < 60) {
    return t('summary.minutes', { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  if (remainingMins === 0) {
    return t('summary.hours', { count: hours });
  }
  return t('summary.hoursAndMinutes', { hours, mins: remainingMins });
}
