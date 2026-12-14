import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import { createPersonServerFlag } from '../person-server-flag';

/**
 * The board brands Boardsesh can bring a logbook in from: every Aurora board
 * (Kilter included, through its own sign-in) and MoonBoard. Spray walls, Woods,
 * Quantum and the rest have no import path, so the offer never names them.
 */
export const IMPORTABLE_BOARD_TYPES: readonly string[] = Object.freeze([...AURORA_BOARDS, 'moonboard']);

export function isImportableBoardType(boardType: string | null | undefined): boardType is string {
  return typeof boardType === 'string' && IMPORTABLE_BOARD_TYPES.includes(boardType);
}

/** At most this many lifetime ticks makes a FEW_TICKS climber, 0 included. */
export const LOGBOOK_IMPORT_FEW_TICKS_MAX = 11;
/** An account at most this many days old is a NEW_ACCOUNT. */
export const LOGBOOK_IMPORT_NEW_ACCOUNT_DAYS = 7;
/** STARTED_FROM_ZERO: the first Boardsesh tick was logged at least this many days ago… */
export const LOGBOOK_IMPORT_STARTED_FROM_ZERO_DAYS = 60;
/** …on at least this many different days. */
export const LOGBOOK_IMPORT_STARTED_FROM_ZERO_CLIMBING_DAYS = 5;

export const LOGBOOK_IMPORT_ONBOARDING_FLAG = 'logbook-import-onboarding';

/**
 * The app's `logbook-import-onboarding` flag, asked per climber. The backend
 * reads it only for the one thing the app does not start: the arrival push.
 * Fails closed (services/person-server-flag.ts).
 */
export const logbookImportOnboardingFlag = createPersonServerFlag(LOGBOOK_IMPORT_ONBOARDING_FLAG);
