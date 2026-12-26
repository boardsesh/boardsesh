import { useCallback, type ReactNode } from 'react';
import { isBy } from '../../../lib/climb-videos/log-videos';
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import { useVideosByLog, type VideosByLog } from '../../climb-videos/use-log-videos';
import { NOTE_ROW_PICTURE } from './ClimberNoteRow';
import { isAnonymousLog, type ClimberEntry, type ClimberLog } from './climber-log-model';

/**
 * The videos on other climbers' logs of one climb. They are in the climb's own list of videos, which the player
 * asks for anyway, so they cost no request more.
 */
export function useClimberVideos({
  boardName,
  climbUuid,
  enabled,
  leaveClimb,
  leaveSheet,
}: {
  boardName: string;
  climbUuid: string | null;
  enabled: boolean;
  leaveClimb?: (push: () => void) => void;
  /** Closes the sheet the rows are in, and only then opens. */
  leaveSheet?: (open: () => void) => void;
}): {
  source: VideosByLog;
  hasVideo: (log: ClimberLog) => boolean;
  renderVideos: (entry: ClimberEntry) => ReactNode;
} {
  const source = useVideosByLog(boardName, climbUuid ?? '', enabled && climbUuid !== null);
  const { byLog } = source;
  const hasVideo = useCallback(
    // A climber who goes unnamed on a wall must not be named by their video.
    (log: ClimberLog) =>
      !isAnonymousLog(log, boardName) && (byLog.get(log.uuid) ?? []).some((row) => isBy(row, log.userId)),
    [byLog, boardName],
  );
  const renderVideos = useCallback(
    ({ log }: ClimberEntry) =>
      hasVideo(log) ? (
        <ClimbLogVideos
          logUuid={log.uuid}
          climberId={log.userId}
          source={source}
          leaveClimb={leaveClimb}
          leaveSheet={leaveSheet}
          about={log.userDisplayName ?? undefined}
          style={NOTE_ROW_PICTURE}
        />
      ) : null,
    [hasVideo, source, leaveClimb, leaveSheet],
  );
  return { source, hasVideo, renderVideos };
}
