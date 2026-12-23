/**
 * How a gym's boards read on a row and a pin (verdict §3, §4.1).
 *
 * - A confirmed setup (`src` k, a, o) reads "{Brand} {layout} {size}": "Kilter
 *   Original 12×12". Sizes always use "×".
 * - Only an Aurora crawl (`src` a) adds "adjustable" or "fixed at 45°". No other
 *   board ever shows a degree number: 40° is a default on most rows, not a fact.
 * - Anything else (an Aurora default, a MoonBoard sync, a board from your own
 *   gyms) reads "{Brand} · setup not confirmed".
 * - Never the board's own name ("Branden Tam's Kilter…").
 * - Identical lines collapse ("· 2 boards"); a row shows two lines, then
 *   "+3 more boards".
 */
import { boardConfigLabel, formatBoardDisplayName } from '@boardsesh/board-config';
import type { MapPinFamily } from '@boardsesh/velvet-tokens';
import { GYM_FINDER_COPY, copy, type CopyRef } from './copy-keys';
import { catalogueRank, compareText, type FinderBoard } from './finder-gym';

export interface BoardLine {
  boardType: string;
  /** "Kilter Original 12×12", or the brand alone. Plain text: brands and product names are not translated. */
  label: string;
  confirmed: boolean;
  /** Joined after the label with " · ": "adjustable", "fixed at 45°", "setup not confirmed", "2 boards". */
  qualifiers: CopyRef[];
  /** How many identical boards this line stands for. */
  count: number;
}

export interface BoardLines {
  lines: BoardLine[];
  /** "+{{count}} more boards", counting boards, not lines; null when every line fits. */
  more: CopyRef | null;
}

export const MAX_ROW_BOARD_LINES = 2;

/** "12 x 12" and "12x12" read "12×12" wherever a label came from. */
function withTimesSign(label: string): string {
  return label.replace(/(\d)\s*[xX]\s*(\d)/g, '$1×$2');
}

/** One board's line. */
export function formatBoardLine(board: FinderBoard): BoardLine {
  const brand = formatBoardDisplayName(board.boardType);
  if (!board.confirmed) {
    return {
      boardType: board.boardType,
      label: brand,
      confirmed: false,
      qualifiers: [copy(GYM_FINDER_COPY.board.notConfirmed)],
      count: 1,
    };
  }
  const config = boardConfigLabel({
    boardType: board.boardType,
    layoutId: board.layoutId ?? 0,
    sizeId: board.sizeId ?? 0,
  });
  const qualifiers: CopyRef[] = [];
  if (board.src === 'a' && board.angleState === 'adjustable') {
    qualifiers.push(copy(GYM_FINDER_COPY.board.adjustable));
  } else if (board.src === 'a' && board.angleState === 'fixed') {
    // Degrees only for a real angle: "fixed at 0°" is never a fact.
    const angle = board.fixedAngle !== null && board.fixedAngle > 0 ? board.fixedAngle : null;
    qualifiers.push(
      angle === null ? copy(GYM_FINDER_COPY.board.fixed) : copy(GYM_FINDER_COPY.board.fixedAt, { angle }),
    );
  }
  return {
    boardType: board.boardType,
    label: withTimesSign(config ? `${brand} ${config}` : brand),
    confirmed: true,
    qualifiers,
    count: 1,
  };
}

function lineKey(line: BoardLine): string {
  return JSON.stringify([line.label, line.qualifiers]);
}

/**
 * A gym's board lines: identical boards collapsed, brands in catalogue order
 * (Kilter, Tension, MoonBoard, then the rest), confirmed setups first within a
 * brand, at most `maxLines`.
 */
export function formatBoardLines(boards: readonly FinderBoard[], maxLines: number = MAX_ROW_BOARD_LINES): BoardLines {
  const byKey = new Map<string, BoardLine>();
  for (const board of boards) {
    const line = formatBoardLine(board);
    const key = lineKey(line);
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byKey.set(key, line);
    }
  }
  const lines = [...byKey.values()]
    .sort(
      (left, right) =>
        catalogueRank(left.boardType) - catalogueRank(right.boardType) ||
        Number(right.confirmed) - Number(left.confirmed) ||
        compareText(left.label, right.label),
    )
    .map((line) =>
      line.count > 1
        ? { ...line, qualifiers: [...line.qualifiers, copy(GYM_FINDER_COPY.board.count, { count: line.count })] }
        : line,
    );
  const hidden = lines.slice(maxLines).reduce((sum, line) => sum + line.count, 0);
  return {
    lines: lines.slice(0, maxLines),
    more: hidden > 0 ? copy(GYM_FINDER_COPY.row.moreBoards, { count: hidden }) : null,
  };
}

/** The letter each board type puts on a pin. */
export const PIN_LETTERS: Readonly<Record<string, string>> = {
  kilter: 'K',
  tension: 'T',
  moonboard: 'M',
  grasshopper: 'G',
  decoy: 'D',
  soill: 'S',
  quantum: 'Q',
  woods: 'W',
  touchstone: 'TS',
};

const PRIMARY_TYPES = ['kilter', 'tension', 'moonboard'] as const;
const MAX_PIN_CHARACTERS = 3;

/**
 * The letters on a gym's pin and row badge, at most three characters: "K",
 * "KT", "KTM", "TS", "K+" (Kilter and a long-tail board), "KT+". Kilter,
 * Tension and MoonBoard each get their letter; the long tail gets one letter
 * only when there is nothing else, and "+" stands for the rest. A gym with no
 * boards has no letters.
 */
export function pinLetters(boardTypes: readonly string[]): string {
  const types = new Set(boardTypes);
  const primary = PRIMARY_TYPES.filter((boardType) => types.has(boardType)).map((boardType) => PIN_LETTERS[boardType]);
  const others = [...types]
    .filter((boardType) => !(PRIMARY_TYPES as readonly string[]).includes(boardType))
    .sort((left, right) => catalogueRank(left) - catalogueRank(right));
  const letters = primary.length > 0 ? primary.join('') : (PIN_LETTERS[others[0]] ?? '');
  const unnamed = primary.length > 0 ? others.length : Math.max(0, others.length - (letters ? 1 : 0));
  if (!letters) {
    return others.length > 0 ? '+' : '';
  }
  if (unnamed === 0) {
    return letters;
  }
  return letters.length + 1 <= MAX_PIN_CHARACTERS ? `${letters}+` : `${letters.slice(0, MAX_PIN_CHARACTERS - 1)}+`;
}

/** Which fill the pin takes: the first of Kilter, Tension, MoonBoard it has, else the long-tail grey. */
export function pinFamily(boardTypes: readonly string[]): MapPinFamily {
  return PRIMARY_TYPES.find((boardType) => boardTypes.includes(boardType)) ?? 'other';
}
