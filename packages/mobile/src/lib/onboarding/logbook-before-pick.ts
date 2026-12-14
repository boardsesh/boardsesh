// "Bring your logbook" before the first board pick, as data. Behind the
// `logbook-import-onboarding` flag the logbook question comes first and the
// board pick second, for a new account's first run and for the Settings replay
// alike:
//
//   first run   logbook step → /boards?firstBoard=1 → Climbs
//   replay      framing card → logbook step (a preview) → board step → Climbs
//
// Pure, so every branch is tested; the routes only follow what this decides.
import type { UserBoard } from '@boardsesh/shared-schema';
import { FIRST_BOARD_PICKER_HREF } from '../boards/first-board-mode';
import { isLogbookImportBrand, rowKeyForBrand, type ListRowKey } from '../logbook-import/logbook-import-model';

/**
 * Which logbook step is showing. `first-run`: a new account, with a real
 * once-only offer it records. `replay`: Settings' walkthrough replay, a preview
 * that reads and records nothing.
 */
export type LogbookBeforePickMode = 'first-run' | 'replay';

/** The `source` the first run opens the logbook step with. */
const FIRST_RUN_SOURCE = 'first-board';
/** `replay=1` marks the Settings replay on `/onboarding`. */
const REPLAY_PARAM_VALUE = '1';

/** Where the launch gate sends a new account with an offer, before the picker. */
export const FIRST_RUN_LOGBOOK_HREF = {
  pathname: '/onboarding',
  params: { step: 'logbook', source: FIRST_RUN_SOURCE },
} as const;

/** What Settings' "Replay walkthrough" opens. */
export const REPLAY_WALKTHROUGH_HREF = { pathname: '/onboarding', params: { replay: REPLAY_PARAM_VALUE } } as const;

/** Whether `/onboarding` was opened by Settings' replay. */
export function isReplayWalkthrough(params: { replay?: string }): boolean {
  return params.replay === REPLAY_PARAM_VALUE;
}

/**
 * The brand-agnostic logbook step's mode, or null when `/onboarding?step=logbook`
 * is the launch gate's branded page instead.
 */
export function logbookBeforePickModeFor(params: { source?: string; replay?: string }): LogbookBeforePickMode | null {
  if (isReplayWalkthrough(params)) {
    return 'replay';
  }
  return params.source === FIRST_RUN_SOURCE ? 'first-run' : null;
}

/** The `onboarding` param on `/import-logbook`, read back. Anything else is the ordinary route. */
export function parseLogbookBeforePickMode(value: unknown): LogbookBeforePickMode | null {
  return value === 'first-run' || value === 'replay' ? value : null;
}

export type FirstRunEntryInput = {
  /** `logbook-import-onboarding` is on. */
  enabled: boolean;
  signedIn: boolean;
  offline: boolean;
  /** The server's answer: null for none, a failed read or a timeout. */
  offer: object | null;
};

/**
 * Where the launch gate opens a new account's first run: the logbook step only
 * with the flag on, signed in, online and an offer in hand. Every other answer
 * is the picker, so the pick is never blocked.
 */
export function decideFirstRunEntry(input: FirstRunEntryInput): 'logbook' | 'picker' {
  if (!input.enabled || !input.signedIn || input.offline || input.offer === null) {
    return 'picker';
  }
  return 'logbook';
}

/** Where the framing card's Continue goes: the logbook step on a replay with the flag on, else the board step. */
export function hrefAfterFramingCard(input: { replay: boolean; logbookEnabled: boolean }) {
  if (input.replay && input.logbookEnabled) {
    return { pathname: '/onboarding', params: { step: 'logbook', replay: REPLAY_PARAM_VALUE } } as const;
  }
  return { pathname: '/onboarding', params: { step: 'board' } } as const;
}

type Href = { pathname: string; params: Record<string, string> };

/**
 * The board pick that follows the logbook step, whether the climber answered
 * "Not now" or came back from an import. A chosen brand rides along so the
 * board step can put that brand's boards first.
 */
export function boardPickHref(mode: LogbookBeforePickMode, row: ListRowKey | null): Href {
  if (mode === 'first-run') {
    return { pathname: FIRST_BOARD_PICKER_HREF.pathname, params: { ...FIRST_BOARD_PICKER_HREF.params } };
  }
  return { pathname: '/onboarding', params: row ? { step: 'board', brand: row } : { step: 'board' } };
}

/**
 * The import a brand row opens: that brand's first step, and back to the pick
 * when it closes. A first run is the offer, so the list's `Logbook Import
 * Opened` reads `entry=offer`, as from the branded page. A replay is a preview
 * of that offer and must not count as it: no `entry`, so the list reads `other`.
 */
export function importHref(mode: LogbookBeforePickMode, row: ListRowKey): Href {
  if (mode === 'first-run') {
    return { pathname: '/import-logbook', params: { board: row, onboarding: mode, entry: 'offer' } };
  }
  return { pathname: '/import-logbook', params: { board: row, onboarding: mode } };
}

/** The row a `board` param names, so a return from the import knows which brand was chosen. */
export function rowForBoardParam(board: unknown): ListRowKey | null {
  if (board === 'other') {
    return 'other';
  }
  return isLogbookImportBrand(board) ? rowKeyForBrand(board) : null;
}

/**
 * Boards of the chosen brand first, everything else after, each group in the
 * order it came in (so viewer-owned boards still lead within it). No brand, or
 * a param that names none, leaves the list as it was.
 */
export function rankBoardsForRow(boards: readonly UserBoard[], row: ListRowKey | null): UserBoard[] {
  if (row === null) {
    return [...boards];
  }
  const matches = (board: UserBoard) =>
    isLogbookImportBrand(board.boardType) && rowKeyForBrand(board.boardType) === row;
  return [...boards.filter(matches), ...boards.filter((board) => !matches(board))];
}
