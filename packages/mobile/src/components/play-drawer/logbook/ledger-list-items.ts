import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbLedger, LedgerAngleSection, LedgerDay } from '@boardsesh/profile-stats';

/** One row of the full logbook list: an angle heading, or one day under it. */
export type LedgerListItem =
  | { kind: 'angle'; key: string; section: LedgerAngleSection<LogbookEntry> }
  | {
      kind: 'day';
      key: string;
      day: LedgerDay<LogbookEntry>;
      angle: number;
      /** The angle has more than one day, so each day prints its own try count. */
      showDayTries: boolean;
    };

/**
 * Flattens the ledger for a virtualised list: each angle heading followed by
 * every one of its days, in ledger order. No caps here; the list only
 * mounts what is on screen.
 */
export function buildLedgerListItems(ledger: ClimbLedger<LogbookEntry>): LedgerListItem[] {
  const items: LedgerListItem[] = [];
  for (const section of ledger.angles) {
    items.push({ kind: 'angle', key: `angle:${section.angle}`, section });
    const showDayTries = section.dayCount > 1;
    for (const day of section.days) {
      items.push({
        kind: 'day',
        key: `day:${section.angle}:${day.dayKey}`,
        day,
        angle: section.angle,
        showDayTries,
      });
    }
  }
  return items;
}
