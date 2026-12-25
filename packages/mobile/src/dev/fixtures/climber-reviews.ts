import type { ClimberReport, ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const person = (displayName: string) => ({ id: displayName.toLowerCase(), displayName, avatarUrl: null });

export const climberReport = (changes: Partial<ClimberReport> = {}): ClimberReport => ({
  id: '1',
  reason: 'BULLYING',
  note: null,
  reporter: person('Kim'),
  nameThen: null,
  pictureChanged: false,
  createdAt: hoursAgo(3),
  outcome: null,
  adminNote: null,
  resolvedAt: null,
  ...changes,
});

/** A climber who waits for an admin. Without anything else: with one report. */
export function climberReviewItem({
  climber,
  ...changes
}: Partial<Omit<ClimberReviewItem, 'climber'>> & {
  climber?: Partial<ClimberReviewItem['climber']>;
} = {}): ClimberReviewItem {
  const reports = changes.reports ?? [climberReport()];
  const waiting = reports.filter(({ outcome }) => outcome === null);
  return {
    climber: { ...person('Morgan'), ...climber },
    waitingReports: waiting.length,
    waitingSince: hoursAgo(3),
    upTo: waiting.at(-1)?.id ?? '1',
    postingStopped: false,
    ...changes,
    reports,
  };
}
