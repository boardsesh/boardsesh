import { useCallback, useContext, useRef } from 'react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import { parseBoardPath, parseNamedBoardPath, toBoardName } from '@boardsesh/board-config';
import { useSaveTick } from '@boardsesh/board-react';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { clampAttempts } from '@boardsesh/play-view';
import { track } from '../../lib/analytics';
import type { Undated } from '../../lib/attempts/types';
import { nowMs } from '../../lib/clock';
import { isSprayFirstSendGradeRequired } from '../../lib/graphql/extract-error-message';
import { useBoardBySlug, useSessionSummary } from '../../lib/graphql/hooks';
import { usePrivacySettingsNow } from '../../lib/graphql/hooks/use-privacy';
import { sprayWallUuidFor } from '../../lib/spray/spray-wall-registry';
import { LogNotSaved } from '../../lib/video-post/log-not-saved';
import { QueueSessionIdContext, useSessionBoardPath } from '../../providers/queue/queue-contexts';
import { selectedTickReportingTime } from '../logbook/climbed-at';
import { climbedAtOf, startOf, type Filmed } from './use-new-log-day';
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

/**
 * Asks when the session started that a video without a filming time was imported for. Null without one, or when it is
 * gone by now. Rejects while nobody can say, because the log would land on the day it is posted.
 */
function useAskImportedFor(undated: Undated | undefined): () => Promise<{ id: string; startedMs: number } | null> {
  const id = undated?.sessionId ?? null;
  const { data: known, refetch } = useSessionSummary(id);
  return async () => {
    if (id === null) {
      return null;
    }
    // Without a signal the question would wait for one, and Post with it.
    const session = known ?? (onlineManager.isOnline() ? (await refetch()).data : undefined);
    if (session === undefined) {
      throw new Error('Nobody knows when the session was');
    }
    const startedMs = startOf(session);
    return startedMs === null ? null : { id, startedMs };
  };
}

/**
 * Puts the climb in the logbook the way the video shows it. Rejects with `LogNotSaved` when this phone can't
 * keep it. With offline logs it waits in the phone's queue from here on, so the server can still refuse it
 * later: then the video is on a log that isn't there, and only its climber can watch it (`useVideoAudience`).
 */
export function useSaveNewLog(
  target: VideoPostTarget,
  { filmedMs, undated }: Filmed,
): (log: LogToSave) => Promise<void> {
  const { t } = useTranslation('video');
  const { t: climbsT } = useTranslation('climbs');
  const { t: settingsT } = useTranslation('settings');
  const client = useQueryClient();
  const { climb, layoutId, isBenchmark = false } = target;
  const filmedIn = useSessionFilmedIn(target, filmedMs);
  const askImportedFor = useAskImportedFor(undated);
  const { mutateAsync } = useSaveTick(toBoardName(climb.boardName));
  const accountNow = usePrivacySettingsNow();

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
    return !onlineManager.isOnline() ? climbsT('mobile.logAscent.offlineErrorMessage') : t('log.notSaved');
  };
  const save = async (log: LogToSave) => {
    const { uuid, status, tries, boardUuid, privacy } = log;
    const account = accountNow();
    if (privacy && account && account.privacyRevision !== privacy.privacyRevision) {
      // The server would refuse it, and from the phone's queue nobody would hear.
      throw new LogNotSaved(settingsT('privacy.revisionChanged'));
    }
    const now = nowMs();
    const attemptCount = clampAttempts(tries, status);
    const wallUuid = layoutId === undefined ? undefined : sprayWallUuidFor(climb.boardName, layoutId);
    const onBoard = wallUuid ?? boardUuid;
    try {
      const importedFor = await askImportedFor();
      const sessionId = importedFor?.id ?? filmedIn;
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
        climbedAt: climbedAtOf(importedFor?.startedMs ?? filmedMs, now),
        reportingTime: selectedTickReportingTime(new Date(importedFor?.startedMs ?? now), importedFor === null),
        ...(sessionId && { sessionId }),
        ...(layoutId !== undefined && { layoutId }),
        ...(onBoard && { boardUuid: onBoard }),
      });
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
