// The Logbook screen's FlashList data with sessions on: the capsule row first,
// then each parent's pinned header and the rows of its card. The shared
// builder (`buildLogbookSessionRows`) decides the parents; this adds what only
// the screen needs: where a row sits in its card (for the corners), the
// sticky indices, and, when the grade strip is on, each complete parent's
// grade spread. One pass over the rows, no per-row scans.

import type { SessionGradeDistributionItem } from '@boardsesh/shared-schema';
import type { LogbookGroupUnit, LogbookScreenListRow } from '../logbook-list-rows';

/** Where a row sits in its session's card, for the corner radius. */
export type LogbookCardPosition = 'first' | 'middle' | 'last' | 'only';

type SourceHeaderRow = Extract<LogbookScreenListRow, { type: 'session-header' | 'day-header' }>;
/** A pinned row, plus the board types of its loaded ticks (a day group's "Imported from Kilter"). */
export type LogbookHeaderRow = SourceHeaderRow & { boardTypes: Set<string> };
type SummaryRow = Extract<LogbookScreenListRow, { type: 'session-summary' }>;
type SubdividerRow = Extract<LogbookScreenListRow, { type: 'subdivider' }>;
type EntryRow = Extract<LogbookScreenListRow, { type: 'entry' }>;
type DividerRow = Extract<LogbookScreenListRow, { type: 'divider' }>;

export type LogbookControlsRow = { type: 'controls'; key: 'controls' };
export type LogbookCardSummaryRow = SummaryRow & {
  cardPosition: LogbookCardPosition;
  /** The header's board types (the same set): one board means the grade strip uses its scale. */
  boardTypes: ReadonlySet<string>;
  /** The parent's grade spread, only with the grade strip on and every row loaded. */
  gradeDistribution: SessionGradeDistributionItem[] | null;
};
export type LogbookCardSubdividerRow = SubdividerRow & { cardPosition: LogbookCardPosition };
/** A tick row; `cardPosition` null outside a parent (a non-date sort has no headers). */
export type LogbookCardEntryRow = EntryRow & { cardPosition: LogbookCardPosition | null };

export type LogbookSessionScreenRow =
  | LogbookControlsRow
  | LogbookHeaderRow
  | DividerRow
  | LogbookCardSummaryRow
  | LogbookCardSubdividerRow
  | LogbookCardEntryRow;

export type LogbookSessionScreenRows = {
  rows: LogbookSessionScreenRow[];
  stickyHeaderIndices: number[];
};

type CardRow = LogbookCardSummaryRow | LogbookCardSubdividerRow | LogbookCardEntryRow;

const CONTROLS_ROW: LogbookControlsRow = { type: 'controls', key: 'controls' };
const NO_BOARD_TYPES: ReadonlySet<string> = new Set();

export function cardPositionAt(index: number, count: number): LogbookCardPosition {
  if (count === 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

function effectiveGradeName(tick: LogbookGroupUnit): string | null {
  return tick.difficultyName ?? tick.consensusDifficultyName ?? null;
}

/** Grade spread of a parent's ticks, a unit's own ticks counted one by one. */
function distributionOf(entries: readonly LogbookGroupUnit[]): SessionGradeDistributionItem[] {
  const byGrade = new Map<string, SessionGradeDistributionItem>();
  for (const entry of entries) {
    for (const tick of entry.groupItems ?? [entry]) {
      const grade = effectiveGradeName(tick);
      if (!grade) {
        continue;
      }
      const item = byGrade.get(grade) ?? { grade, flash: 0, send: 0, attempt: 0 };
      item[tick.status] += 1;
      byGrade.set(grade, item);
    }
  }
  return Array.from(byGrade.values());
}

export function buildLogbookSessionScreenRows(
  source: readonly LogbookScreenListRow[],
  { withControls, gradeStrip }: { withControls: boolean; gradeStrip: boolean },
): LogbookSessionScreenRows {
  const rows: LogbookSessionScreenRow[] = [];
  const stickyHeaderIndices: number[] = [];
  if (source.length === 0) {
    // An empty list keeps FlashList's empty state; the screen draws the capsules there.
    return { rows, stickyHeaderIndices };
  }
  if (withControls) {
    rows.push(CONTROLS_ROW);
  }

  let card: CardRow[] = [];
  let cardHeader: LogbookHeaderRow | null = null;
  let cardEntries: LogbookGroupUnit[] = [];
  const closeCard = () => {
    const count = card.length;
    card.forEach((row, index) => {
      row.cardPosition = cardPositionAt(index, count);
      if (row.type === 'session-summary' && gradeStrip && cardHeader?.header.complete) {
        row.gradeDistribution = distributionOf(cardEntries);
      }
    });
    card = [];
    cardHeader = null;
    cardEntries = [];
  };

  for (const row of source) {
    switch (row.type) {
      case 'session-header':
      case 'day-header': {
        closeCard();
        const headerRow: LogbookHeaderRow = { ...row, boardTypes: new Set() };
        cardHeader = headerRow;
        stickyHeaderIndices.push(rows.length);
        rows.push(headerRow);
        break;
      }
      case 'divider':
        rows.push(row);
        break;
      case 'session-summary': {
        // No numbers yet (a day group or a session still loading): nothing to
        // say, so no row; the card then starts at its first climb.
        if (row.header.stats == null) {
          break;
        }
        const summaryRow: LogbookCardSummaryRow = {
          ...row,
          cardPosition: 'only',
          boardTypes: cardHeader?.boardTypes ?? NO_BOARD_TYPES,
          gradeDistribution: null,
        };
        card.push(summaryRow);
        rows.push(summaryRow);
        break;
      }
      case 'subdivider': {
        const subdividerRow: LogbookCardSubdividerRow = { ...row, cardPosition: 'middle' };
        if (cardHeader) {
          card.push(subdividerRow);
        }
        rows.push(subdividerRow);
        break;
      }
      case 'entry': {
        const entryRow: LogbookCardEntryRow = { ...row, cardPosition: cardHeader ? 'only' : null };
        if (cardHeader) {
          card.push(entryRow);
          cardEntries.push(row.item);
          cardHeader.boardTypes.add(row.item.boardType);
        }
        rows.push(entryRow);
        break;
      }
    }
  }
  closeCard();
  return { rows, stickyHeaderIndices };
}
