import { lazy, Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { movePublishedAttempt } from '../../lib/attempts/published-attempt';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { contentAudience } from '../../lib/graphql/content-audience';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { setClimbVideoLog } from '../../lib/video-post/climb-video-requests';
import { useConfirm } from '../../providers/dialog-provider';
import { useClimbLogs } from '../climb-videos/use-climb-logs';
import { audienceWord } from '../climb-videos/audience-word';
import { opensUpTo } from '../climb-videos/who-watches';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import type { LogAudience } from '../video-post/audience';
import { useIsLogRefused } from '../video-post/use-is-log-refused';
import { forgetVideoAudience, useVideoAudience, type VideoAudience } from '../video-post/use-video-audience';

const VideoLogSheet = lazy(() => import('../climb-videos/VideoLogSheet'));

export type ChangeLog = {
  /** The log it is on now, also when the list that this page was opened from says otherwise. */
  logUuid: string | null;
  /** For its climber, on a video that not everyone can watch. */
  whoWatches: string | null;
  /** The server doesn't have its log, so nobody else can watch. `refused`: and it won't come in by itself. */
  noLog: 'refused' | 'not-yet' | null;
  /** Null where it can't be changed. */
  open: (() => void) | null;
  isOpen: boolean;
  sheet: ReactNode;
};

/** "Change log" on one of the climber's own videos: the likes, the comments and who can watch follow the log. */
export function useChangeLog(
  video: ShownVideo,
  generation: number,
  { canChange, isActive, nested }: { canChange: boolean; isActive: boolean; nested?: NestedSheet },
): ChangeLog {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const client = useQueryClient();
  const confirm = useConfirm();
  const { id, climb, isMine, stage } = video;
  const isTheirs = canChange && isMine && stage.kind === 'live';
  const [changed, setChanged] = useState<{ id: string; logUuid: string } | null>(null);
  const logUuid = changed?.id === id ? changed.logUuid : video.logUuid;
  const { data: isMounted, visible, open: show, close, clearIfClosed } = useDeferredSheetData<true>();
  const { logs, list, askAgain } = useClimbLogs(climb, isMounted === true);
  const { data: account } = usePrivacySettings({ enabled: isTheirs });
  // Only for the page in front of them. Without a log it asks again and again.
  const audience = useVideoAudience(isTheirs && isActive ? id : null);
  const isRefused = useIsLogRefused(climb.uuid, logUuid ?? video.post?.logUuid ?? null, audience === 'no-log');
  const [isSaving, setSaving] = useState(false);
  const isBusy = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = useCallback(() => {
    setProblem(null);
    show(true);
  }, [show]);

  const audienceOfPicked = async (uuid: string): Promise<LogAudience> => {
    if (!account) {
      return 'unknown';
    }
    return account.enabled
      ? contentAudience('tick', uuid).then(
          ({ audience: ofPicked }) => ofPicked,
          () => 'unknown' as const,
        )
      : 'public';
  };
  /** Nobody new gets to watch before they have said yes to it. */
  const isFineWith = async (uuid: string): Promise<boolean> => {
    const opens = opensUpTo(audience === 'no-log' ? 'only_me' : audience, await audienceOfPicked(uuid));
    if (opens === null) {
      return true;
    }
    return confirm({
      title: t('log.whoTitle'),
      message: {
        public: t('log.opensEveryone'),
        followers: t('log.opensFollowers'),
        unknown: t('log.opensUnknown'),
      }[opens],
      confirmLabel: t('log.change'),
      cancelLabel: common('actions.cancel'),
    });
  };
  const save = async (uuid: string) => {
    if (isBusy.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    if (uuid === logUuid) {
      close();
      return;
    }
    isBusy.current = true;
    setProblem(null);
    setSaving(true);
    try {
      // They can sign out while they are being asked.
      if (!(await isFineWith(uuid)) || !isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      await setClimbVideoLog(id, uuid);
      setChanged({ id, logUuid: uuid });
      forgetVideoAudience(client, id);
      refreshVideoLists(client);
      const log = logs.find((each) => each.uuid === uuid);
      if (log) {
        const { boardName, uuid: climbUuid } = climb;
        const on = { uuid, angle: log.angle, isMirror: log.is_mirror };
        // Only this phone's note of it: the video is where it should be either way.
        void movePublishedAttempt(id, { boardName, climbUuid }, on).catch(() => {});
      }
      close();
    } catch (error) {
      reportHandledError(error, { tags: { source: 'climb-video', op: 'log' } });
      setProblem(hasGraphqlErrorCode(error, 'CLIMB_VIDEO_LOG') ? t('log.cantGo') : t('place.notSaved'));
    } finally {
      isBusy.current = false;
      setSaving(false);
    }
  };
  const whoWatches: Record<VideoAudience, string | null> = {
    'no-log': isRefused ? t('player.logRefused') : t('player.untilLog'),
    only_me: audienceWord('only_me', t),
    followers: audienceWord('followers', t),
    public: null,
    unknown: null,
  };
  const missing = isRefused ? 'refused' : 'not-yet';
  return {
    logUuid,
    whoWatches: whoWatches[audience],
    noLog: audience === 'no-log' ? missing : null,
    // Until it is live its log goes up with it, and nobody else sees one that was taken down.
    open: isTheirs ? open : null,
    isOpen: visible,
    sheet: isMounted ? (
      <Suspense fallback={null}>
        <VideoLogSheet
          nested={nested}
          logs={logs}
          list={list}
          // Null would be a new log, and a video without one says that it has none.
          chosenUuid={logUuid ?? undefined}
          newAngle={null}
          isSaving={isSaving}
          problem={problem}
          visible={visible}
          onPick={(uuid) => {
            if (uuid !== null) {
              void save(uuid);
            }
          }}
          onAskAgain={askAgain}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
