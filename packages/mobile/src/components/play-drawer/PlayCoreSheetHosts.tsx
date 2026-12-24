import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { LogbookNoteSurface } from '@boardsesh/analytics';
import { useMountedOnFirstOpen } from '../../hooks/use-mounted-on-first-open';
import { resolveTickDefaultGradeName } from '../../lib/boardsesh-grade-display';
import { LogAscentSheet } from '../LogAscentSheet';
import { PlayDrawerSectionsSheet } from './PlayDrawerSectionsSheet';
import { AddBetaVideoSheet } from '../AddBetaVideoSheet';
import { AddToPlaylistSheet } from '../AddToPlaylistSheet';
import { LogbookFullSheet } from './logbook/LogbookFullSheet';
import { LogbookNoteSheet } from './logbook/LogbookNoteSheet';
import type { LogbookNoteTarget } from './logbook/use-logbook-note-sheet';
import { EveryoneSheet } from './climbers/EveryoneSheet';
import { LogThreadSheet } from './climbers/LogThreadSheet';
import type { ClimbersSheets } from './climbers/use-climbers-sheets';
import { statsAreFromAnotherSprayAngle } from './spray-stats-angle';
import { ReportClimbSheet } from '../report-climb/ReportClimbSheet';
import { AngleSelectorSheet } from './AngleSelectorSheet';
import { BleControlSheetHost } from '../ble/BleControlSheetHost';
import { BoardSheetStatusLine } from './BoardSheetStatusLine';
import type { BoardSheetStatus } from './wall-control';
import type { BoardConfig, PlayDrawerProps } from './play-drawer-types';
import type { PlayerButtonsPreviewBoard } from '../player-buttons/PlayerButtonsPreview';

type ComposerTarget = { climb: Climb; boardConfig: BoardConfig } | null;

export type PlayCoreSheetHostsProps = {
  displayedClimb: Climb | null | undefined;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  boardConfig: BoardConfig;
  activeAngle: number;
  climbBoardMismatch: boolean;
  sectionsSettingsOpen: boolean;
  /** View options lists the Active holds switch: the climb on screen or the active board is a MoonBoard. */
  sectionsListActiveHolds: boolean;
  /** The board on screen, for View options' buttons preview. */
  buttonsPreviewBoard: PlayerButtonsPreviewBoard;
  addBetaVideoOpen: boolean;
  addToPlaylistOpen: boolean;
  fullLogbookClimbUuid: string | null;
  /** The log whose note is being written; null while the composer is closed. */
  noteTarget: LogbookNoteTarget | null;
  noteSurface: LogbookNoteSurface;
  /** The Climbers card's full list and the thread under one log. */
  climbersSheets: ClimbersSheets;
  isAuthenticated: boolean;
  reportClimbOpen: boolean;
  angleSelectorVisible: boolean;
  isTickBarActive: boolean;
  bleControlVisible: boolean;
  /** The climb the board sheet's Turn off all lights marks dark: the one on the wall. */
  wallClearedTarget: string | null;
  composerCredentialScope: number;
  betaVideoTarget: ComposerTarget;
  playlistTarget: ComposerTarget;
  reportTarget: ComposerTarget;
  tickTarget: (NonNullable<ComposerTarget> & { isMirror: boolean }) | null;
  /** The tick's board when it isn't the climber's own (#8510): the sheet's subtitle names it. */
  tickBoardLabel: string | null;
  isMirrored: boolean;
  boardseshActive: boolean;
  sessionId: string | null;
  onAngleChange: PlayDrawerProps['onAngleChange'];
  handleCloseSectionsSettings: () => void;
  handleCloseSubDrawer: () => void;
  handleCloseAddBetaVideo: () => void;
  handleCloseAddToPlaylist: () => void;
  handleCloseFullLogbook: () => void;
  handleCloseNote: () => void;
  handleCloseReportClimb: () => void;
  handleTickBarDismiss: () => void;
  handleCloseBleControl: () => void;
  /** The board sheet's Light every climb row (#7113), where the swipe is offered. */
  onBoardSheetDrive?: () => void;
  /** The board sheet's status line (spec B3): what the wall button says, uncapped. */
  boardSheetStatus?: BoardSheetStatus | null;
};

/**
 * These first-use hosts stay under the player's existing view controller. A
 * Fragment preserves the native tree; visibility and pinned targets remain in
 * Core, and each opened host survives closing until the player itself leaves.
 */
export function PlayCoreSheetHosts({
  displayedClimb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  boardConfig,
  activeAngle,
  climbBoardMismatch,
  sectionsSettingsOpen,
  sectionsListActiveHolds,
  buttonsPreviewBoard,
  addBetaVideoOpen,
  addToPlaylistOpen,
  fullLogbookClimbUuid,
  noteTarget,
  noteSurface,
  climbersSheets,
  isAuthenticated,
  reportClimbOpen,
  angleSelectorVisible,
  isTickBarActive,
  bleControlVisible,
  wallClearedTarget,
  composerCredentialScope,
  betaVideoTarget,
  playlistTarget,
  reportTarget,
  tickTarget,
  tickBoardLabel,
  isMirrored,
  boardseshActive,
  sessionId,
  onAngleChange,
  handleCloseSectionsSettings,
  handleCloseSubDrawer,
  handleCloseAddBetaVideo,
  handleCloseAddToPlaylist,
  handleCloseFullLogbook,
  handleCloseNote,
  handleCloseReportClimb,
  handleTickBarDismiss,
  handleCloseBleControl,
  onBoardSheetDrive,
  boardSheetStatus = null,
}: PlayCoreSheetHostsProps) {
  const mountSectionsSettings = useMountedOnFirstOpen(sectionsSettingsOpen);
  const mountAddBetaVideo = useMountedOnFirstOpen(addBetaVideoOpen);
  const mountAddToPlaylist = useMountedOnFirstOpen(addToPlaylistOpen);
  const fullLogbookOpen = fullLogbookClimbUuid !== null;
  const mountFullLogbook = useMountedOnFirstOpen(fullLogbookOpen);
  const mountNote = useMountedOnFirstOpen(noteTarget !== null);
  const mountEveryone = useMountedOnFirstOpen(climbersSheets.everyoneOpen);
  const mountLogThread = useMountedOnFirstOpen(climbersSheets.thread !== null);
  const mountReportClimb = useMountedOnFirstOpen(reportClimbOpen);
  const mountAngleSelector = useMountedOnFirstOpen(angleSelectorVisible);
  const mountLogAscent = useMountedOnFirstOpen(isTickBarActive);
  const mountBleControl = useMountedOnFirstOpen(bleControlVisible);
  // Resolve once, retaining the pinned identity through dismiss animations.
  const tickClimb = tickTarget?.climb ?? displayedClimb;
  const tickBoard = tickTarget?.boardConfig.boardName ?? boardName;
  const tickAngle = tickTarget?.boardConfig.angle ?? angle;
  const otherSprayAngle = statsAreFromAnotherSprayAngle(tickBoard, tickClimb, tickAngle);

  return (
    <>
      {mountSectionsSettings && (
        <PlayDrawerSectionsSheet
          visible={sectionsSettingsOpen}
          onClose={handleCloseSectionsSettings}
          previewBoard={buttonsPreviewBoard}
          listsActiveHolds={sectionsListActiveHolds}
        />
      )}
      {/* Sub-drawers: @expo/ui native .sheet()s presented from within the player
          route's view controller, so they stack ABOVE it. Every one of them is
          mounted on first open, then kept. */}

      {/* Sub-drawer: Share your beta — opened from ⋯ → "Add beta video" or the
          Beta Videos section "+" button. */}
      {mountAddBetaVideo && (
        <AddBetaVideoSheet
          key={`beta-${composerCredentialScope}`}
          visible={addBetaVideoOpen}
          climb={betaVideoTarget?.climb ?? displayedClimb ?? null}
          boardName={(betaVideoTarget?.boardConfig.boardName ?? boardName) as BoardName}
          layoutId={betaVideoTarget?.boardConfig.layoutId ?? layoutId}
          sizeId={betaVideoTarget?.boardConfig.sizeId ?? sizeId}
          setIds={betaVideoTarget?.boardConfig.setIds ?? setIds}
          angle={betaVideoTarget?.boardConfig.angle ?? angle}
          onClose={handleCloseAddBetaVideo}
        />
      )}

      {/* Sub-drawer: Add to playlist — opened from ⋯. The player's own host,
          because the root one presents under `/play` and flashes closed (#3294).
          Pinned to the climb ⋯ was opened on, and keyed on the credential scope
          like the composers, so a sign-out can't carry a half-typed playlist name
          into the next account. */}
      {mountAddToPlaylist && (
        <AddToPlaylistSheet
          key={`playlist-${composerCredentialScope}`}
          visible={addToPlaylistOpen}
          climb={playlistTarget?.climb ?? displayedClimb ?? null}
          boardName={(playlistTarget?.boardConfig.boardName ?? boardName) as BoardName}
          layoutId={playlistTarget?.boardConfig.layoutId ?? layoutId}
          sizeId={playlistTarget?.boardConfig.sizeId ?? sizeId}
          setIds={playlistTarget?.boardConfig.setIds ?? setIds}
          angle={playlistTarget?.boardConfig.angle ?? angle}
          onClose={handleCloseAddToPlaylist}
        />
      )}

      {/* Sub-drawer: the climber's full history on this climb, opened from the
          Logbook card when it holds more than one log. Mounted on first open. */}
      {mountFullLogbook && (
        <LogbookFullSheet
          visible={fullLogbookOpen}
          climbUuid={fullLogbookClimbUuid}
          boardName={boardName as BoardName}
          layoutId={layoutId}
          angle={angle}
          onClose={handleCloseFullLogbook}
        />
      )}

      {/* Sub-drawer: the note composer for one of the climber's own logs, opened
          from the Logbook card in the player or in the landscape iPad's panel.
          Keyed on the credential scope: it holds unsaved words. */}
      {mountNote && (
        <LogbookNoteSheet
          key={`note-${composerCredentialScope}`}
          target={noteTarget}
          boardseshActive={boardseshActive}
          surface={noteSurface}
          onClose={handleCloseNote}
        />
      )}

      {/* Sub-drawer: everybody who logged this climb, opened from the Climbers
          card. A log opened from that list has its thread inside this sheet. */}
      {mountEveryone && (
        <EveryoneSheet
          key={`climbers-${composerCredentialScope}`}
          visible={climbersSheets.everyoneOpen}
          climb={displayedClimb ?? null}
          boardName={boardName}
          angle={angle}
          isAuthenticated={isAuthenticated}
          onClose={climbersSheets.closeEveryone}
          onOpenProfile={climbersSheets.cardActions.onOpenProfile}
          onSignIn={climbersSheets.cardActions.onSignIn}
        />
      )}

      {/* Sub-drawer: one log's likes and replies, opened from the Climbers card
          or from the climber's own Logbook card. Keyed like the composers: it
          holds a half-written reply. */}
      {mountLogThread && (
        <LogThreadSheet
          key={`thread-${composerCredentialScope}`}
          target={climbersSheets.thread}
          isAuthenticated={isAuthenticated}
          onClose={climbersSheets.closeThread}
          onOpenProfile={climbersSheets.cardActions.onOpenProfile}
          onSignIn={climbersSheets.cardActions.onSignIn}
        />
      )}

      {/* Sub-drawer: Report climb — opened from ⋯. Mounted on first open and
          then kept, so it never unmounts between reports — which is why it
          resets its own form on each fresh open rather than on unmount. */}
      {mountReportClimb && (
        <ReportClimbSheet
          key={`report-${composerCredentialScope}`}
          visible={reportClimbOpen}
          climb={reportTarget?.climb ?? displayedClimb ?? null}
          boardName={(reportTarget?.boardConfig.boardName ?? boardName) as BoardName}
          layoutId={reportTarget?.boardConfig.layoutId ?? layoutId}
          sizeId={reportTarget?.boardConfig.sizeId ?? sizeId}
          setIds={reportTarget?.boardConfig.setIds ?? setIds}
          angle={reportTarget?.boardConfig.angle ?? angle}
          onClose={handleCloseReportClimb}
        />
      )}

      {/* Sub-drawer: Angle selector. Mounted on first open, then toggled via `visible`. */}
      {mountAngleSelector && (
        <AngleSelectorSheet
          visible={angleSelectorVisible}
          onClose={handleCloseSubDrawer}
          boardName={boardConfig.boardName}
          layoutId={boardConfig.layoutId}
          // Per-angle stats are read against the board above; a climb from
          // another board has none there, so ask for none.
          climbUuid={climbBoardMismatch ? undefined : displayedClimb?.uuid}
          currentAngle={activeAngle}
          onAngleChange={(newAngle) => {
            onAngleChange?.(newAngle);
            handleCloseSubDrawer();
          }}
        />
      )}

      {/* Tick sheet — a 60% sub-drawer so the climb image stays visible while
          logging. Presents over the player route. The displayedClimb guard stays;
          the host is mounted on first open. */}
      {mountLogAscent && tickClimb && (
        <LogAscentSheet
          key={`tick-${composerCredentialScope}`}
          climb={tickClimb}
          visible={isTickBarActive}
          onClose={handleTickBarDismiss}
          climbUuid={tickClimb.uuid}
          climbName={tickClimb.name}
          boardName={tickBoard}
          angle={tickAngle}
          isMirror={tickTarget?.isMirror ?? isMirrored}
          isBenchmark={tickClimb.benchmark_difficulty != null}
          baseAscensionistCount={otherSprayAngle ? 0 : (tickClimb.ascensionist_count ?? 0)}
          layoutId={tickTarget?.boardConfig.layoutId ?? layoutId}
          sizeId={tickTarget?.boardConfig.sizeId ?? sizeId}
          setIds={tickTarget?.boardConfig.setIds ?? setIds}
          sessionId={sessionId}
          boardLabel={tickBoardLabel}
          // Outline the displayed consensus as a reference. Only a personal
          // opinion can preselect the grade being logged.
          consensusGradeName={
            otherSprayAngle
              ? undefined
              : (resolveTickDefaultGradeName(tickClimb, boardseshActive, tickBoard) ?? tickClimb.difficulty)
          }
        />
      )}

      {/* BLE controls (Re-light / Turn off all lights / Disconnect), opened by the
          lightbulb long-press. Hosted here so it presents ABOVE the player route
          (the app-root instance would land behind it). Mounted on first open. */}
      {mountBleControl && (
        <BleControlSheetHost
          visible={bleControlVisible}
          controlClimbTarget={displayedClimb}
          onClose={handleCloseBleControl}
          // The player's sheet is the board's actions; the lighting switches
          // live in Settings › Board (#7000).
          showLightingSwitches={false}
          clearedClimbUuid={wallClearedTarget}
          onDrive={onBoardSheetDrive}
          status={boardSheetStatus ? <BoardSheetStatusLine status={boardSheetStatus} /> : undefined}
        />
      )}
    </>
  );
}
