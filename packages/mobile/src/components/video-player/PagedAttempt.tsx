import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useRailLayout } from '../../lib/video-rail';
import { usePartyProfile } from '../../providers/party-profile-provider';
import { useAttemptPicture } from '../attempts/use-attempt-picture';
import { useOneAtATime } from '../attempts/use-one-at-a-time';
import { useRemoval } from '../attempts/use-removal';
import { useIsPosted } from '../climb-videos/use-post-fates';
import { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { climbLine } from '../video-compare/climb-line';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { useReviewSend } from '../video-post/use-review-send';
import { AttemptEditor } from './AttemptEditor';
import { AttemptPill } from './AttemptPill';
import { AttemptRail } from './AttemptRail';
import type { PageParts } from './FeedPage';
import { openVideo } from './open-video';
import { RailClimb } from './RailClimb';
import type { AttemptTurn } from './VideoPager';
import { useAttemptMenu } from './use-attempt-menu';
import { useAttemptNotice } from './use-attempt-notice';
import { useAttemptNow, useAttemptSource } from './use-attempt-source';
import { useOpenClimb } from './use-open-climb';
import { useVideoClimb } from './use-video-climb';
import { VideoNames } from './VideoNames';
import { useOneAfterAnother, VideoPage } from './VideoPage';
import type { ReadPlace } from './WatchPlayer';
import type { VideoNews } from './turns';

/** Nobody keeps count of what a climber watches of their own attempts, and the server never hears about them. */
const NO_LOOK = { hear: () => {}, replay: () => {}, did: () => {} };
const NO_CLIMB = {};

export type PagedAttemptProps = AttemptTurn & {
  /** As the list had it. */
  attempt: Attempt;
  archive: Archive;
  /** Null when the player lies on My attempts. */
  seeAttempts: (() => void) | null;
  /** Where they are in it. It outlives this page. */
  place: RefObject<ReadPlace>;
  onClose: () => void;
};

/**
 * A private attempt on its page in the pager. It plays from this phone and stays on it. So there is nothing here
 * that needs other people: no likes, no comments, no link, and no place in a watch history.
 */
export const PagedAttempt = memo(function PagedAttempt({
  attempt: listed,
  archive,
  seeAttempts,
  place,
  number,
  total,
  isActive,
  limits,
  isNext,
  sound,
  isAlone,
  onNews: tellPager,
  hasTurned,
  next,
  hasPrevious,
  onTurn,
  onBusy,
  onClose,
}: PagedAttemptProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const railLayout = useRailLayout();
  const me = usePartyProfile();
  const tell = useTell();
  const dismiss = usePlayerDismissAndWait();
  const [attempt, setNow] = useAttemptNow(archive, listed);
  const { climbName, width, height, startMs, endMs } = attempt;
  const isPosted = useIsPosted([attempt.postId]);
  const onNews = useCallback((news: VideoNews) => tellPager(number - 1, news), [tellPager, number]);

  /** The player goes first: whatever comes next is under it. */
  const leave = useCallback(
    async (then: () => void) => {
      if ((await dismiss()).status === 'dismissed') {
        then();
      }
    },
    [dismiss],
  );
  const openPosted = useCallback((video: ShownVideo) => void leave(() => openVideo({ video })), [leave]);
  const post = useReviewSend(archive, attempt, openPosted);
  const { run, begin, busy: isRemoving, problem, setProblem } = useOneAtATime(archive);
  const askRemoval = useRemoval(archive, run, begin);
  // The app's own messages are under this page on iOS.
  useEffect(() => {
    if (problem) {
      void tell(problem);
      setProblem(undefined);
    }
  }, [problem, tell, setProblem]);
  const { error } = post;
  useEffect(() => {
    if (error) {
      void tell(error);
    }
  }, [error, tell]);

  const [isEditing, setEditing] = useState(false);
  // From their yes on there is no file to go back to, also while this page is still closing.
  const [isRemoved, setRemoved] = useState(false);
  const isWorking = post.busy || isRemoving || isRemoved;
  const isUnderSomething = !useIsFocused() || post.isAskingRules || isWorking;
  const isCovered = isUnderSomething || isEditing;
  const mayPlay = limits !== null;
  const source = useAttemptSource(archive, attempt, {
    isWanted: mayPlay && !isUnderSomething,
    isEditing,
    onNow: setNow,
  });
  const { told, watchable } = source;
  const isStuck = told.kind === 'stuck';
  useEffect(() => {
    if (mayPlay && isStuck) {
      onNews('failed');
      setEditing(false);
    }
  }, [mayPlay, isStuck, onNews]);
  const isBusy = isActive && (isWorking || isEditing);
  useEffect(() => {
    if (isBusy) {
      onBusy(true);
      return () => onBusy(false);
    }
  }, [isBusy, onBusy]);
  useEffect(() => {
    if (isCovered && isActive) {
      // Back from there, it stands where they left it. Whoever keeps it after all just watches on.
      const { opening, runs } = place.current();
      place.current = () => ({ opening, runs: isRemoving && runs });
      onNews('lost');
    }
  }, [isCovered, isActive, isRemoving, place, onNews]);
  // The editor has a player of its own. It gets one once this page and the next have let go of theirs.
  const editor = useOneAfterAnother(isEditing && told.kind === 'open' ? 'editor' : null, isAlone);

  const picture = useAttemptPicture(archive, attempt, false).source;
  const still = useMemo(() => picture && { source: picture, cachePolicy: 'none' as const }, [picture]);
  const { boardName, climbUuid, layoutId, angle, isMirror } = attempt;
  const climb = useMemo(
    () => ({ boardName, uuid: climbUuid, layoutId, name: climbName || null, difficulty: null, angle, isMirror }),
    [boardName, climbUuid, layoutId, climbName, angle, isMirror],
  );
  const known = useVideoClimb(climb, NO_CLIMB, true);
  const line = climbLine({ ...climb, difficulty: known?.climb.difficulty ?? null }, formatGrade, t);
  const openClimb = useOpenClimb({ known, isFromClimb: false, look: NO_LOOK, dismiss });

  const edit = useCallback(() => setEditing(true), []);
  const canRemove = (attempt.local || attempt.link !== undefined) && !attempt.cloud && !attempt.transferPending;
  const seeAll = useCallback(() => (seeAttempts ? void leave(seeAttempts) : onClose()), [seeAttempts, leave, onClose]);
  const remove = useCallback(
    () =>
      askRemoval({
        selected: [attempt],
        done: () => {
          setRemoved(true);
          onClose();
        },
      }),
    [askRemoval, attempt, onClose],
  );
  const menu = useAttemptMenu({
    edit: isStuck ? null : edit,
    seeAttempts: seeAll,
    remove: canRemove ? remove : null,
  });

  const label = [t('card.yours'), isPosted ? t('attempts.shared') : t('attemptPage.notPosted')].join(', ');
  const spot = total === null ? t('pager.number', { number }) : t('pager.position', { number, total });
  const spoken = useRef('');
  spoken.current = [spot, label, climbName, line].filter(Boolean).join(', ');
  // A layout effect, to come before what the page has to say about the video.
  useLayoutEffect(() => {
    if (isActive && hasTurned) {
      announceQueued(spoken.current);
    }
  }, [isActive, hasTurned]);
  const turns = useMemo(
    () => ({
      onNext: next ? () => onTurn(1) : null,
      isLast: next === 'end',
      onPrevious: hasPrevious ? () => onTurn(-1) : null,
    }),
    [next, hasPrevious, onTurn],
  );
  const notice = useAttemptNotice(archive, attempt, source, post.cloud);

  if (editor !== null && told.kind === 'open') {
    return (
      <AttemptEditor
        attempt={attempt}
        uri={told.uri}
        archive={archive}
        onClose={() => setEditing(false)}
        onSaved={(saved) => {
          setNow(saved);
          if (saved.startMs !== startMs || saved.endMs !== endMs) {
            // Another part of the video, so where they were in it says nothing.
            place.current = () => ({ opening: FROM_THE_START, runs: true });
          }
          setEditing(false);
        }}
      />
    );
  }
  const size = { width, height };
  const isWaiting = isWorking || isEditing;
  const parts: PageParts = {
    label,
    size,
    still,
    onClose,
    // The library doesn't say which of them have any.
    sound,
    like: null,
    menu,
    names: (
      <VideoNames
        name={t('compare.you')}
        face={{ name: me.username ?? null, avatarUrl: me.avatarUrl ?? null }}
        climbName={climbName || null}
        climbLine={line}
        onOpenClimb={openClimb}
        place={isPosted ? null : t('attemptPage.onlyYou')}
        action={post.review && !isPosted ? { title: t('post.post'), onPress: post.review } : null}
      />
    ),
    rail: (
      <AttemptRail
        onEdit={isStuck ? null : edit}
        climb={known && openClimb && railLayout.visible.climb ? <RailClimb {...known} onPress={openClimb} /> : null}
      />
    ),
  };
  // The sheets stay where they are in the tree while the page behind them changes, or they would close.
  return (
    <>
      <VideoPage
        page={parts}
        watchable={isCovered ? null : watchable}
        isActive={isActive}
        isNext={isNext}
        limits={limits}
        onNews={onNews}
        turns={turns}
        notice={mayPlay && (isWaiting || !isCovered) ? notice : null}
        seconds={(endMs - startMs) / 1000}
        place={place}
        look={NO_LOOK}
        hasControls
      />
      <AttemptPill size={size} isPosted={isPosted} />
      {post.sheet}
    </>
  );
});
