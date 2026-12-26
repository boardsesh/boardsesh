// The climber's whole history on one climb, opened from the Logbook card's
// "See all 4 logs" row. The card itself shows only the newest log (it lives in
// the play drawer's plain ScrollView); this sheet is where a long project's every
// day and every log is reachable, through a virtualised list.
//
// Driven by a controlled `climb` prop and mounted INSIDE PlayDrawer, so the
// ModalSheet coordinator presents it above the `/play` modal. A root-level
// sheet would land underneath it. The note composer opens over the list, so it
// is mounted inside this sheet: iOS presents one sheet per presenter, and a
// sibling would close the list to show itself.
import { useCallback, useMemo, useRef, useState } from 'react';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import { deriveClimbTimeline, parseTickTime } from '@boardsesh/profile-stats';
import { LogbookFullSheetView } from './LogbookFullSheetView';
import { LogbookNoteSheet } from './LogbookNoteSheet';
import type { ProjectHistory } from './LogbookProjectHeader';
import { ledgerDayKeys } from './day-label';
import { isNoteMissing, logStatus, newestLog, noteText } from './logbook-note';
import { useClimbLedger } from './use-climb-ledger';
import type { FullLogbookActions, LogbookNoteTarget } from './use-logbook-note-sheet';
import type { NoteDrafts } from './use-note-drafts';
import { useOwnLogVideos } from './use-own-log-videos';
import { useLeaveAfterDismiss } from '../climbers/use-leave-after-dismiss';
import { useClimbSubtitle } from '../climbers/use-climb-subtitle';
import { useMountedOnFirstOpen } from '../../../hooks/use-mounted-on-first-open';
import { nowMs } from '../../../lib/clock';
import type { ManagedSheetHandle } from '../../../providers/sheet-presentation-provider';

type LogbookFullSheetProps = {
  /** The climb the sheet is open for; null while it is closed. */
  climb: Climb | null;
  boardName: BoardName;
  layoutId: number;
  /** The angle the board is set to: its line leads the per-angle recap. */
  angle: number;
  /** The log whose note is being written from this sheet; null while the composer is closed. */
  noteTarget: LogbookNoteTarget | null;
  noteDrafts: NoteDrafts;
  noteActions: FullLogbookActions;
  boardseshActive: boolean;
  onClose: () => void;
  onCloseNote: () => void;
  /** Closes the player, and then goes somewhere else. */
  leaveClimb: (push: () => void) => void;
};

const NO_DAYS: ReadonlySet<string> = new Set();
const COMPLETE: ProjectHistory = { kind: 'complete' };
const LOADING: ProjectHistory = { kind: 'loading' };
const ignorePrompt = () => {};
const TIMELINE_OPTIONS = {
  statusOf: logStatus,
  hasNote: (entry: LogbookEntry) => noteText(entry) !== null,
};

export function LogbookFullSheet({
  climb,
  boardName,
  layoutId,
  angle,
  noteTarget,
  noteDrafts,
  noteActions,
  boardseshActive,
  onClose,
  onCloseNote,
  leaveClimb,
}: LogbookFullSheetProps) {
  const visible = climb !== null;
  // The climb this sheet was last opened for. PlayDrawer keeps the sheet
  // mounted after its first open and hands it null once it closes, so holding
  // the climb here does two jobs: the rows stay put while the sheet animates out
  // (a climb change must not swap in the next climb's history mid-dismiss), and
  // a closed sheet neither fetches nor re-derives a ledger for every climb the
  // drawer moves through. Scoped to the board, so a board switch drops it.
  const [held, setHeld] = useState<{ climb: Climb; boardName: BoardName } | null>(null);
  if (climb !== null && (held?.climb !== climb || held.boardName !== boardName)) {
    setHeld({ climb, boardName });
  }
  const shownClimb = climb ?? (held?.boardName === boardName ? held.climb : null);
  const climbUuid = shownClimb?.uuid ?? null;
  const subtitle = useClimbSubtitle(shownClimb, boardName);
  const { ledger, fetched, error, offline, retry } = useClimbLedger(boardName, climbUuid, angle);
  const timeline = useMemo(() => deriveClimbTimeline(ledger, TIMELINE_OPTIONS), [ledger]);
  const promptUuid = useMemo(() => {
    const newest = newestLog(ledger)?.entry;
    return newest && isNoteMissing(newest) ? newest.uuid : null;
  }, [ledger]);

  // Also while the sheet animates out, so its rows do not move under the climber.
  const failed = error !== null;
  const history = useMemo<ProjectHistory>(() => {
    // Nothing to wait for before the first open, or after a board switch.
    if (fetched || climbUuid === null) {
      return COMPLETE;
    }
    return offline || failed ? { kind: 'missing', offline, onRetry: retry } : LOADING;
  }, [fetched, climbUuid, offline, failed, retry]);

  // Days the climber opened stay open while the sheet does. Tagged with the
  // climb, so another climb's list never starts with days open.
  const [opened, setOpened] = useState<{ climbUuid: string | null; days: ReadonlySet<string> } | null>(null);
  const openedDays = opened !== null && opened.climbUuid === climbUuid ? opened.days : NO_DAYS;
  const openDays = useCallback(
    (dayKeys: readonly string[]) => {
      setOpened((previous) => ({
        climbUuid,
        days: new Set([...(previous?.climbUuid === climbUuid ? previous.days : NO_DAYS), ...dayKeys]),
      }));
    },
    [climbUuid],
  );
  const forgetOpenedDays = useCallback(() => setOpened(null), []);

  const sheetRef = useRef<ManagedSheetHandle>(null);
  // The list's own native sheet, which the composer is presented from. Its id
  // never changes once the list is mounted, and a tap in the list proves it is.
  const [listSheetId, setListSheetId] = useState<string | undefined>();
  const mountNote = useMountedOnFirstOpen(noteTarget !== null);
  const { onWriteNote, onNotePromptSeen } = noteActions;
  const writeNote = useCallback(
    (entry: LogbookEntry) => {
      setListSheetId(sheetRef.current?.sheetId);
      // A day open only because of its note must not fold when the note is cleared.
      openDays([parseTickTime(entry.climbed_at).format('YYYY-MM-DD')]);
      onWriteNote(entry);
    },
    [openDays, onWriteNote],
  );
  // The composer goes first; the coordinator holds the list's dismissal until it
  // has. Only the composer over this list: the card's own can be what displaced it.
  const writing = noteTarget !== null;
  const closeSheet = useCallback(() => {
    if (writing) {
      onCloseNote();
    }
    onClose();
  }, [writing, onCloseNote, onClose]);

  const { leave, onFullyDismissed: goOn } = useLeaveAfterDismiss(closeSheet);
  const { renderVideos, openDays: daysOnShow } = useOwnLogVideos({
    boardName,
    layoutId,
    climb: shownClimb,
    timeline,
    openedDays,
    enabled: visible,
    leaveClimb,
    leaveSheet: leave,
  });
  const handleFullyDismissed = useCallback(() => {
    forgetOpenedDays();
    goOn();
  }, [forgetOpenedDays, goOn]);

  return (
    <LogbookFullSheetView
      ref={sheetRef}
      visible={visible}
      subtitle={subtitle}
      timeline={timeline}
      angles={ledger.angles}
      boardAngle={angle}
      boardName={boardName}
      showMirrorTag={boardSupportsMirroring(boardName, layoutId)}
      history={history}
      promptUuid={promptUuid}
      openedDays={daysOnShow}
      dayKeys={ledgerDayKeys(nowMs())}
      onOpenDays={openDays}
      onWriteNote={writeNote}
      // A closed sheet keeps its rows, and nobody sees them. The switch back also
      // makes the question measure itself again on the next open.
      onNotePromptSeen={visible ? onNotePromptSeen : ignorePrompt}
      onClose={closeSheet}
      onFullyDismissed={handleFullyDismissed}
      renderVideos={renderVideos}
    >
      {mountNote ? (
        <LogbookNoteSheet
          target={noteTarget}
          drafts={noteDrafts}
          parentSheetId={listSheetId}
          boardseshActive={boardseshActive}
          onClose={onCloseNote}
        />
      ) : null}
    </LogbookFullSheetView>
  );
}
