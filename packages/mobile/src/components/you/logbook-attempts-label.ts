import { displayedAttemptCount, logbookAttemptsKind } from '@boardsesh/logbook';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type LogbookAttemptsText = {
  /** "Flash", "Flash · 5 tries", "3 tries", "Project · 6 tries". */
  label: string;
  /** Tries to read aloud; null for a bare flash. */
  triesSpoken: string | null;
};

/**
 * A Logbook row's result words, shared by the day-divider row and the
 * session-card row. A grouped flash day (flash plus later repeats) keeps its
 * summed tries ("Flash · 5 tries"); a lone flash stays a bare "Flash", even an
 * imported one carrying a contradictory attemptCount above 1.
 */
export function logbookAttemptsText(
  status: 'flash' | 'send' | 'attempt',
  attemptCount: number,
  groupTries: number | undefined,
  t: Translate,
): LogbookAttemptsText {
  const kind = logbookAttemptsKind(status);
  const triesShown = groupTries ?? displayedAttemptCount(attemptCount);
  const tries = t('mobile.logbook.tries', { count: triesShown });
  const flashShowsTries = groupTries != null && triesShown > 1;
  if (kind === 'flash') {
    const flash = t('mobile.logbook.status.flash');
    return flashShowsTries ? { label: `${flash} · ${tries}`, triesSpoken: tries } : { label: flash, triesSpoken: null };
  }
  if (kind === 'send') {
    return { label: tries, triesSpoken: tries };
  }
  return { label: `${t('mobile.logbook.row.project')} · ${tries}`, triesSpoken: tries };
}
