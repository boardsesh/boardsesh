import type { ScanIssue } from '../attempts/read-ending';

export type FinishSkip = Exclude<ScanIssue, 'unknown'> | 'duplicate' | 'unlinked' | 'edit';
export type SkipCounts = Partial<Record<FinishSkip, number>>;

const labels: Record<FinishSkip, string> = {
  access: 'Missing or restricted in Photos',
  cloud: 'Download needed',
  unlinked: 'No Photos link',
  duplicate: 'Duplicate selection',
  edit: 'Edit date unavailable',
  open: 'Could not open video',
  duration: 'Could not confirm length',
  verification: 'Could not verify version',
  unreadable: 'Scanner could not read video',
};

export function countSkip(counts: SkipCounts, reason: FinishSkip) {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

/** Output only known labels and counts, in a fixed order independent of the selection. */
export function describeSkips(skipped: number, counts?: SkipCounts) {
  if (!counts || !Number.isSafeInteger(skipped) || skipped <= 0) {
    return undefined;
  }
  let total = 0;
  const parts: string[] = [];
  for (const reason of Object.keys(labels) as FinishSkip[]) {
    const count = counts[reason];
    if (count === undefined) {
      continue;
    }
    if (!Number.isSafeInteger(count) || count <= 0) {
      return undefined;
    }
    total += count;
    parts.push(`${labels[reason]} × ${count}`);
  }
  return total === skipped ? `Skipped · ${parts.join(' · ')}` : undefined;
}
