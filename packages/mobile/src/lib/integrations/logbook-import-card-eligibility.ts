import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import { hasNoLinkedBoardAccount } from './board-link-eligibility';

/** Boards whose logbook can be brought over: every Aurora board, and MoonBoard. */
export function hasLogbookImportPath(boardType: string | null | undefined): boardType is string {
  return !!boardType && (boardType === 'moonboard' || (AURORA_BOARDS as readonly string[]).includes(boardType));
}

export type LogbookImportCardInput = {
  /** `logbook-import-onboarding`. Off keeps today's Progress page. */
  flagOn: boolean;
  /** Only the profile's owner can bring their own logbook over. */
  viewerIsOwner: boolean;
  /**
   * The account's "anything imported" answer, on a surface that has one (the
   * Profile's summary). `true` hides the card, `null` (still loading) hides it
   * too. Leave it out where there is no such read (Progress): the linked
   * accounts below decide alone.
   */
  hasImportedTicks?: boolean | null;
  /** The ✕ was tapped on this phone. `undefined` while the read is pending. */
  dismissed: boolean | undefined;
  /** Linked Aurora and Kilter accounts. `undefined` until the read succeeds. */
  credentials: readonly { boardType: string }[] | undefined;
  /** MoonBoard's `/status`. `undefined` until the read succeeds. */
  moonBoard: { linked: boolean; import: unknown; importOpen: boolean } | undefined;
  /** The board type the climber has the most climbs on, else the active board. */
  mainBoardType: string | null | undefined;
};

/**
 * Whether the card can show at all before anything is read from the server or
 * the phone. False asks for nothing: no linked accounts, no MoonBoard status,
 * no stored dismissal.
 */
export function logbookImportCardMayShow({
  flagOn,
  viewerIsOwner,
  hasImportedTicks,
}: Pick<LogbookImportCardInput, 'flagOn' | 'viewerIsOwner' | 'hasImportedTicks'>): boolean {
  return flagOn && viewerIsOwner && hasImportedTicks !== true && hasImportedTicks !== null;
}

/**
 * The board type the card offers to import, or `null` to show nothing. Progress
 * and the one-scroll Profile both decide through here.
 *
 * Every unknown reads as "don't show": a card that flashes at a climber who
 * linked an account months ago is worse than one that appears a beat late.
 * A linked account, any MoonBoard import or an imported tick counts as
 * "already brought over", since each one is how imported ticks reach Boardsesh.
 */
export function logbookImportCardBoard(input: LogbookImportCardInput): string | null {
  const { dismissed, credentials, moonBoard, mainBoardType } = input;
  if (!logbookImportCardMayShow(input) || dismissed !== false) {
    return null;
  }
  if (hasNoLinkedBoardAccount(credentials) !== true) {
    return null;
  }
  if (!moonBoard || moonBoard.linked || moonBoard.import) {
    return null;
  }
  if (!hasLogbookImportPath(mainBoardType)) {
    return null;
  }
  // The card opens the in-app import, which MoonBoard only takes while the
  // backend accepts imports; a closed import has nothing to offer.
  if (mainBoardType === 'moonboard' && !moonBoard.importOpen) {
    return null;
  }
  return mainBoardType;
}
