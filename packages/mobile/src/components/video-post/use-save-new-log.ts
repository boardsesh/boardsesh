import { useCallback, useContext, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import { parseBoardPath, parseNamedBoardPath, toBoardName } from '@boardsesh/board-config';
import { useSaveTick, useUpdateTick } from '@boardsesh/board-react';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { clampAttempts } from '@boardsesh/play-view';
import { useIsOffline } from '../../hooks/use-is-offline';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { isSprayFirstSendGradeRequired } from '../../lib/graphql/extract-error-message';
import { useBoardBySlug, useSessionSummary } from '../../lib/graphql/hooks';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { sprayWallUuidFor } from '../../lib/spray/spray-wall-registry';
import { LogNotSaved } from '../../lib/video-post/log-not-saved';
import { QueueSessionIdContext, useSessionBoardPath } from '../../providers/queue/queue-contexts';
import type { VideoPostTarget } from './video-post-target';

/** What the climber says about a try that is not in their logbook yet. */
export type NewLog = { status: 'flash' | 'send' | 'attempt'; tries: number };

type LogToSave = NewLog & {
  /** Also when it is saved again, so the server knows it for the same log. */
  uuid: string;
  boardUuid: string | null;
  /** Goes along with the log itself, so it never is more open than this, not even for a moment. */
  privacy: PrivacyPublicationInput | undefined;
};

/** The session they are in, for a video that was filmed during it and on its board. */
function useSessionFilmedIn({ climb, layoutId }: VideoPostTarget, filmedMs: number | null): string | null {
  const sessionId = useContext(QueueSessionIdContext)?.sessionId ?? null;
  const path = useSessionBoardPath();
  const { data: session } = useSessionSummary(filmedMs === null ? null : sessionId);
  const { data: named } = useBoardBySlug(parseNamedBoardPath(path)?.slug ?? null);
  const board = parseBoardPath(path) ?? (named ? { boardName: named.boardType, layoutId: named.layoutId } : null);
  const startedMs = Date.parse(session?.startedAt ?? '');
  const isOnItsBoard = board?.boardName === climb.boardName && board.layoutId === layoutId;
  return filmedMs !== null && filmedMs >= startedMs && isOnItsBoard ? sessionId : null;
}

/** When the climb in the video was climbed. A phone whose clock was off while filming can say tomorrow. */
export const climbedAtOf = (filmedMs: number | null, now: number) =>
  new Date(Math.min(filmedMs ?? now, now)).toISOString();

const isSameLog = (left: LogToSave, right: LogToSave) =>
  left.status === right.status &&
  left.tries === right.tries &&
  left.boardUuid === right.boardUuid &&
  left.privacy?.audience === right.privacy?.audience;

/**
 * Puts the climb in the logbook the way the video shows it. Rejects with `LogNotSaved` when this phone can't
 * keep it. With offline logs it waits in the phone's queue from here on, so the server can still refuse it
 * later: then the video is on a log that isn't there, and only its climber can watch it (`useVideoAudience`).
 */
export function useSaveNewLog(target: VideoPostTarget, filmedMs: number | null): (log: LogToSave) => Promise<void> {
  const { t } = useTranslation('video');
  const { t: climbsT } = useTranslation('climbs');
  const { t: settingsT } = useTranslation('settings');
  const client = useQueryClient();
  const { climb, layoutId, isBenchmark = false } = target;
  const sessionId = useSessionFilmedIn(target, filmedMs);
  const { mutateAsync } = useSaveTick(toBoardName(climb.boardName));
  const { mutateAsync: update } = useUpdateTick();
  const { data: account } = usePrivacySettings();
  /** What was sent already. It can have arrived although we heard nothing back. */
  const sent = useRef<LogToSave[]>([]);
  const isOffline = useIsOffline();

  const why = (error: unknown): string => {
    if (hasGraphqlErrorCode(error, 'PRIVACY_REVISION_CONFLICT')) {
      // Asked again, or the next try would send the old settings once more.
      void client.invalidateQueries({ queryKey: ['privacySettings'] });
      return settingsT('privacy.revisionChanged');
    }
    if (isSprayFirstSendGradeRequired(error)) {
      return t('log.needsGrade');
    }
    if (hasGraphqlErrorCode(error, 'CLIMB_NOT_FOUND')) {
      return climbsT('mobile.logAscent.climbDeletedMessage');
    }
    return isOffline ? climbsT('mobile.logAscent.offlineErrorMessage') : t('log.notSaved');
  };
  const save = async (log: LogToSave) => {
    const { uuid, status, tries, boardUuid, privacy } = log;
    if (privacy && account && account.privacyRevision !== privacy.privacyRevision) {
      // The server would refuse it, and from the phone's queue nobody would hear.
      throw new LogNotSaved(settingsT('privacy.revisionChanged'));
    }
    const now = nowMs();
    const attemptCount = clampAttempts(tries, status);
    const wallUuid = layoutId === undefined ? undefined : sprayWallUuidFor(climb.boardName, layoutId);
    const onBoard = wallUuid ?? boardUuid;
    const isChanged = sent.current.some((earlier) => !isSameLog(earlier, log));
    sent.current.push(log);
    try {
      await mutateAsync({
        uuid,
        ...(privacy && { privacy }),
        climbUuid: climb.uuid,
        angle: climb.angle,
        isMirror: climb.isMirror,
        status,
        attemptCount,
        quality: null,
        difficulty: null,
        qualityEdited: false,
        difficultyEdited: false,
        opinionAt: new Date(now).toISOString(),
        isBenchmark,
        comment: '',
        climbedAt: climbedAtOf(filmedMs, now),
        reportingTime: { precision: 'instant' },
        ...(sessionId && { sessionId }),
        ...(layoutId !== undefined && { layoutId }),
        ...(onBoard && { boardUuid: onBoard }),
      });
      if (isChanged) {
        // The server keeps the first one that came in under this uuid, and that one said something else.
        await update({
          uuid,
          input: {
            status,
            attemptCount,
            ...(privacy && { privacy }),
            boardUuid: onBoard,
            qualityEdited: false,
            difficultyEdited: false,
          },
        });
      }
    } catch (error) {
      throw new LogNotSaved(why(error));
    }
    track(SHARED_EVENTS.TickLogged, {
      climbUuid: climb.uuid,
      layoutId: layoutId ?? null,
      ...boardTypeProperty(climb.boardName),
      status,
      platform: 'mobile',
      surface: 'mobile_video_post',
      attemptCount,
      hasQuality: false,
      hasDifficulty: false,
      difficulty: null,
      grade: null,
      hasComment: false,
    });
  };
  const latest = useRef(save);
  latest.current = save;
  return useCallback((log: LogToSave) => latest.current(log), []);
}
