import {
  MOONBOARD_CLIMB_MATCH_METHODS,
  type MoonBoardClimbMatchMethod,
  type MoonBoardExportLogRow,
  type MoonBoardImportResult,
} from '@boardsesh/shared-schema';

/** The tallies of a MoonBoard file import: what landed, what was skipped, what failed and why. */

type TallyRow = { status: 'flash' | 'send' | 'attempt' };

export function unresolvedLabel(row: MoonBoardExportLogRow): string {
  return row.problemId != null ? String(row.problemId) : (row.name ?? `line ${row.lineNumber}`);
}

export function compareUnresolvedLabels(first: string, second: string): number {
  return first.localeCompare(second, 'en', { numeric: true, sensitivity: 'base' });
}

export function resultCounts(): MoonBoardImportResult {
  return {
    ticks: { imported: 0, skipped: 0, failed: 0 },
    ascents: { imported: 0, skipped: 0, failed: 0 },
    attempts: { imported: 0, skipped: 0, failed: 0 },
    unresolvedClimbs: [],
    unresolvedAscentClimbs: [],
    unresolvedAttemptClimbs: [],
    matchedBy: Object.fromEntries(MOONBOARD_CLIMB_MATCH_METHODS.map((method) => [method, 0])) as Record<
      MoonBoardClimbMatchMethod,
      number
    >,
  };
}

function pushUnique(items: string[], item: string): void {
  if (!items.includes(item)) {
    items.push(item);
  }
}

export function countSkippedResult(result: MoonBoardImportResult, row: TallyRow): void {
  result.ticks.skipped += 1;
  if (row.status === 'attempt') {
    result.attempts.skipped += 1;
  } else {
    result.ascents.skipped += 1;
  }
}

export function countImportedResult(result: MoonBoardImportResult, row: TallyRow): void {
  result.ticks.imported += 1;
  if (row.status === 'attempt') {
    result.attempts.imported += 1;
  } else {
    result.ascents.imported += 1;
  }
}

export function countFailedResult(
  result: MoonBoardImportResult,
  row: MoonBoardExportLogRow,
  classification?: { status: 'flash' | 'send' | 'attempt' },
): void {
  result.ticks.failed += 1;
  if (classification?.status === 'attempt') {
    result.attempts.failed += 1;
    pushUnique(result.unresolvedAttemptClimbs, unresolvedLabel(row));
  } else if (classification) {
    result.ascents.failed += 1;
    pushUnique(result.unresolvedAscentClimbs, unresolvedLabel(row));
  }
  pushUnique(result.unresolvedClimbs, unresolvedLabel(row));
}
