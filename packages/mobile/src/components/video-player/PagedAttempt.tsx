import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { DRAWN_FRAME } from '@boardsesh/video-edit';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTell } from '../../hooks/use-tell';
import { announceQueued } from '../../lib/announce-queued';
import { savedCrop } from '../../lib/attempts/clip-edit';
import { sameLinkedSource } from '../../lib/attempts/link-version';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { cropTools } from '../../lib/video-edit/exporter';
import { useRailLayout } from '../../lib/video-rail';
import { usePartyProfile } from '../../providers/party-profile-provider';
import { useAttemptPicture } from '../attempts/use-attempt-picture';
import { useOneAtATime } from '../attempts/use-one-at-a-time';
import { useRemoval } from '../attempts/use-removal';
import { useIsPosted } from '../climb-videos/use-post-fates';
import { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { climbLine } from '../video-compare/climb-line';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { useReviewSend, type Refusal } from '../video-post/use-review-send';
import { useShareClip } from '../video-post/use-share-clip';
import { AttemptEditor } from './AttemptEditor';
import { AttemptPill } from './AttemptPill';
import { AttemptRail } from './AttemptRail';
import type { PageParts } from './FeedPage';
import { openVideo } from './open-video';
import { useHasBeenInFront } from './player-visit';
import { RailClimb } from './RailClimb';
import type { AttemptTurn } from './VideoPager';
import { useAttemptMenu } from './use-attempt-menu';
import { useAttemptNotice } from './use-attempt-notice';
import { useAttemptNow, useAttemptSource } from './use-attempt-source';
import { useMarkAttempt } from './use-mark-attempt';
import { useOpenClimb } from './use-open-climb';
import { useVideoClimb } from './use-video-climb';
import { VideoNames } from './VideoNames';
import { useOneAfterAnother, VideoPage } from './VideoPage';
import type { ReadPlace } from './WatchPlayer';
import type { VideoNews } from './turns';

/** Nobody keeps count of what a climber watches of their own attempts, and the server never hears about them. */
const NO_LOOK = { hear: () => {}, replay: () => {}, did: () => {} };
const NO_CLIMB = {};

/** Every tap that did nothing gets an answer, also when it is the same one again. */
function useTellRefusal(refusal: Refusal | null, tell: (words: string) => Promise<void>) {
  const say = useEffectEvent((words: string) => void tell(words));
  useEffect(() => {
    if (refusal) {
      say(refusal.words);
    }
  }, [refusal]);
}

export type PagedAttemptProps = AttemptTurn & {
  /** As the list had it. */
  attempt: Attempt;
  archive: Archive;
  /** Null when the player lies on Your videos. */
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
  const instagram = useShareClip(archive, attempt);
  useTellRefusal(post.error, tell);
  useTellRefusal(instagram.refusal, tell);
  const mark = useMarkAttempt(archive, attempt, setNow, tell);

  // Back on Android can take the player away while the library is still at it.
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const [isEditing, setEditing] = useState(false);
  // From their yes on there is no file to go back to, also while this page is still closing.
  const [isRemoved, setRemoved] = useState(false);
  const isWorking = post.busy || instagram.isBusy || isRemoving || isRemoved;
  const isFocused = useIsFocused();
  // A screen that comes over the editor, such as one from a notification, must not cost them what they did there.
  const isUnderSomething = (!isFocused && !isEditing) || post.isAskingRules || isWorking;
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
  const hasBeenInFront = useHasBeenInFront(isFocused);
  useEffect(() => {
    if (isCovered && isActive && hasBeenInFront) {
      // Back from there, it stands where they left it. Whoever keeps it after all just watches on.
      const { opening, runs } = place.current();
      place.current = () => ({ opening, runs: isRemoving && runs });
      onNews('lost');
    }
  }, [isCovered, isActive, hasBeenInFront, isRemoving, place, onNews]);
  // The editor has a player of its own. It gets one once this page and the next have let go of theirs.
  const editor = useOneAfterAnother(isEditing && told.kind === 'open' ? 'editor' : null, isAlone);

  const [tools] = useState(cropTools);
  const crop = useMemo(() => savedCrop(attempt, tools), [attempt, tools]);
  const picture = useAttemptPicture(archive, attempt, false).source;
  const still = useMemo(() => picture && { source: picture, cachePolicy: 'none' as const }, [picture]);
  const { boardName, climbUuid, layoutId, angle, isMirror } = attempt;
  const climb = useMemo(
    () => ({ boardName, uuid: climbUuid, layoutId, name: climbName || null, difficulty: null, angle, isMirror }),
    [boardName, climbUuid, layoutId, climbName, angle, isMirror],
  );
  const known = useVideoClimb(climb, NO_CLIMB, true);
  const line = climbLine({ ...climb, difficulty: known?.climb.difficulty ?? null }, formatGrade, t);
  // Only the list knows whether the climb's own drawer opened it, and it says so itself.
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
          if (isHere.current) {
            onClose();
          }
        },
      }),
    [askRemoval, attempt, onClose],
  );
  const menu = useAttemptMenu({
    edit: isStuck ? null : edit,
    isSend: attempt.outcome === 'send',
    mark,
    shareToInstagram: instagram.share,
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
        // The library can tell of an edit in their photos while the file from before it is open. Save compares with
        // the video that they saw.
        attempt={attempt.link && !sameLinkedSource(told.of, attempt) ? told.of : attempt}
        uri={told.uri}
        archive={archive}
        onClose={(isOutdated) => {
          setEditing(false);
          if (isOutdated) {
            source.again(false);
          }
        }}
        onSaved={(changed) => {
          setNow({ ...attempt, ...changed });
          if (changed.startMs !== undefined) {
            // Another part of the video, so where they were in it says nothing.
            place.current = () => ({ opening: FROM_THE_START, runs: true });
          }
          setEditing(false);
        }}
      />
    );
  }
  const size = crop ? DRAWN_FRAME : { width, height };
  const isWaiting = isWorking || isEditing;
  const parts: PageParts = {
    label,
    size,
    crop: crop && { aspect: width / height, layout: crop },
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
