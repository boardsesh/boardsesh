import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { LogbookFullSheet } from './LogbookFullSheet';
import { LogbookNoteSheet } from './LogbookNoteSheet';
import type { FullLogbookActions, LogbookNoteTarget } from './use-logbook-note-sheet';
import { useNoteDrafts } from './use-note-drafts';
import { useMountedOnFirstOpen } from '../../../hooks/use-mounted-on-first-open';

type LogbookSheetsProps = {
  /** The climb the full logbook is open for; null while it is closed. */
  fullLogbookClimb: Climb | null;
  boardName: BoardName;
  layoutId: number;
  angle: number;
  /** The log whose note is being written; null while the composer is closed. */
  noteTarget: LogbookNoteTarget | null;
  fullLogbookActions: FullLogbookActions;
  boardseshActive: boolean;
  onCloseFullLogbook: () => void;
  onCloseNote: () => void;
  /** Closes the player, and then goes somewhere else. For a video opened from the full logbook. */
  leaveClimb: (push: () => void) => void;
};

/**
 * The Logbook card's two sheets: the full logbook, and the note composer.
 *
 * iOS presents one sheet per presenter, so the composer has two homes: a sheet
 * of the player for a log on the card, and a sheet of the full logbook for a log
 * in its list. The target says which, so at most one is ever open. Unsaved words
 * and running saves live here, over both, so a note started in one place goes on
 * in the other. Key this on the credential scope: it holds the climber's words.
 */
export function LogbookSheets({
  fullLogbookClimb,
  boardName,
  layoutId,
  angle,
  noteTarget,
  fullLogbookActions,
  boardseshActive,
  onCloseFullLogbook,
  onCloseNote,
  leaveClimb,
}: LogbookSheetsProps) {
  const drafts = useNoteDrafts();
  const inFullLogbook = noteTarget?.surface === 'full_logbook';
  const cardTarget = inFullLogbook ? null : noteTarget;
  const mountFullLogbook = useMountedOnFirstOpen(fullLogbookClimb !== null);
  const mountNote = useMountedOnFirstOpen(cardTarget !== null);
  return (
    <>
      {mountFullLogbook ? (
        <LogbookFullSheet
          climb={fullLogbookClimb}
          boardName={boardName}
          layoutId={layoutId}
          angle={angle}
          noteTarget={inFullLogbook && fullLogbookClimb !== null ? noteTarget : null}
          noteDrafts={drafts}
          noteActions={fullLogbookActions}
          boardseshActive={boardseshActive}
          onClose={onCloseFullLogbook}
          onCloseNote={onCloseNote}
          leaveClimb={leaveClimb}
        />
      ) : null}
      {mountNote ? (
        <LogbookNoteSheet target={cardTarget} drafts={drafts} boardseshActive={boardseshActive} onClose={onCloseNote} />
      ) : null}
    </>
  );
}
