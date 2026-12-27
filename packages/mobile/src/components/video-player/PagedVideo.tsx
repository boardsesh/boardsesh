import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { announceQueued } from '../../lib/announce-queued';
import { posterOf } from '../../lib/climb-videos/poster';
import { isOnServer, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useRailLayout } from '../../lib/video-rail';
import { usePartyProfile } from '../../providers/party-profile-provider';
import { useGetVideo } from '../climb-videos/use-get-video';
import { useOwnStill } from '../climb-videos/use-own-still';
import { climbLine } from '../video-compare/climb-line';
import { CompareGetting } from '../video-compare/ComparePage';
import { useVideoComments } from '../video-comments/use-video-comments';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import { useWhoWatches } from '../video-post/use-who-watches';
import { targetWithoutClimb, videoPostTarget } from '../video-post/video-post-target';
import type { PageParts } from './FeedPage';
import { FollowOnVideo } from './FollowOnVideo';
import type { VideoToWatch } from './open-video';
import { useHasBeenInFront } from './player-visit';
import { compareButton, railParts } from './rail-parts';
import { RailClimb } from './RailClimb';
import type { ReadLimits } from './read-limits';
import type { VideoNews } from './turns';
import { useChangeBoard } from './use-change-board';
import { useChangeLog } from './use-change-log';
import { useClimbLaterOnVideo } from './use-climb-later-on-video';
import { useCompareVideo } from './use-compare-video';
import { useDeleteVideo } from './use-delete-video';
import { useLeaveVideo } from './use-leave-video';
import { useLikeVideo } from './use-like-video';
import { useOpenClimb } from './use-open-climb';
import { useOpenClimbLaterList } from './use-open-climb-later-list';
import { useOwnWords } from './use-own-words';
import { saveVideo, useShareVideoLink } from './use-share-video';
import { useVideoClimb } from './use-video-climb';
import { useVideoMenu } from './use-video-menu';
import { useVideoOnInstagram } from './use-video-on-instagram';
import { useVideoPlace } from './use-video-place';
import type { AskForLinks } from './use-video-links';
import { useVideoTrust } from './use-video-trust';
import { useWatchLook } from './use-watch-look';
import { hasSound, useWatchSource } from './use-watch-source';
import { useWatchedVideo } from './use-watched-video';
import { VideoNames } from './VideoNames';
import { VideoPage } from './VideoPage';
import type { ReadPlace } from './WatchPlayer';
import type { StageNotice } from './WatchStage';

const NO_MENU: CompareMenuAction[] = [];

/** What outlives the page of a video, which goes when they are a few videos further. The same object each time. */
export type SeenVideo = {
  /** Where they are in it. */
  place: RefObject<ReadPlace>;
  /** What it was by then. One of their own that went up again has another id, which the list doesn't know. */
  video: RefObject<ShownVideo>;
};

export type PagedVideoProps = {
  /** This page's own. The rest of `opened` is as true for it as for the video they tapped. */
  shown: ShownVideo;
  opened: VideoToWatch;
  generation: number;
  /** Counts from 1. `total` is null while more may come. */
  number: number;
  total: number | null;
  /** Why it is in the feed, for under the names. */
  why: string | null;
  /** Opens Your videos, for their own log with an attempt that is on no page here. */
  openAttempts?: (() => void) | null;
  /** The one in front of them. */
  isActive: boolean;
  /** Null when it can't have a player. The pager says who can. */
  limits: ReadLimits | null;
  /** It comes after the one in front, so it may load before its turn. */
  isNext: boolean;
  /** No other page has a player. */
  isAlone: boolean;
  /** What happens to the video, for the pager. Always the same function. */
  onNews: (index: number, news: VideoNews) => void;
  /** They swiped to get here, so a screen reader has not read the page yet. */
  hasTurned: boolean;
  /** What the next page is. */
  next: 'video' | 'end' | null;
  hasPrevious: boolean;
  onTurn: (by: 1 | -1) => void;
  /** Shared by all pages. */
  sound: TransportSound;
  /** Whether this climber has a Climb later list at all. */
  offersClimbLater: boolean;
  seen: SeenVideo;
  /** Reported, or its climber blocked. It keeps its page, with nothing on it. */
  isHidden: boolean;
  askForLinks: AskForLinks;
  /** Something other than the video has the page, and a swipe would lose it. */
  onBusy: (isBusy: boolean) => void;
  onClose: () => void;
};

/**
 * One video posted here and everything that can be done with it, on its page in the pager. `memo`, because the
 * pager draws again with every turn, and only the pages whose turn it is or was have anything new to draw.
 */
export const PagedVideo = memo(function PagedVideo({
  shown,
  opened,
  generation,
  number,
  total,
  why,
  openAttempts = null,
  isActive,
  limits,
  isNext,
  isAlone,
  onNews: tellPager,
  hasTurned,
  next,
  hasPrevious,
  onTurn,
  sound: sharedSound,
  offersClimbLater,
  seen,
  isHidden: isGone,
  askForLinks,
  onBusy,
  onClose,
}: PagedVideoProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const railLayout = useRailLayout();

  const { climb: wholeClimb, board, leaveClimb, review, isForWork } = opened;
  // Not again when they swipe back to it.
  const isFirst = !hasTurned && shown.id === opened.video.id;
  const whyFirst = opened.whyFirst && isFirst;
  const { place } = seen;
  const [lastSeen] = useState(() => seen.video.current);
  const { video, follow } = useWatchedVideo(lastSeen);
  const { id, isMine, climb, climber, stage, post, seconds, size, posterUrl } = video;
  const isLive = stage.kind === 'live';
  const counts = isLive && !isMine && !review && !isForWork;
  const isFocused = useIsFocused();
  // Under another screen, such as the climb's drawer, it has no player and counts nothing. The look waits there,
  // so one viewing is one look, and still ends in the background or when the page goes.
  const look = useWatchLook({ videoId: id, generation, isActive, counts });
  const mayPlay = limits !== null;
  const source = useWatchSource(video, mayPlay && !isGone, askForLinks);
  const onNews = useCallback((news: VideoNews) => tellPager(number - 1, news), [tellPager, number]);
  const cannotPlay = isGone || source.kind === 'gone' || source.kind === 'failed' || source.kind === 'nothing';
  useEffect(() => {
    if (mayPlay && cannotPlay) {
      onNews('failed');
    }
  }, [mayPlay, cannotPlay, onNews]);

  const compare = useCompareVideo(video, generation, isActive);
  const { get, isGetting, cancel } = useGetVideo(generation);
  const {
    open: changeLog,
    logUuid,
    whoWatches,
    ...logChange
  } = useChangeLog(video, generation, {
    canChange: !review,
    isActive,
  });
  const onLog = useMemo(() => ({ ...video, logUuid }), [video, logUuid]);
  const remove = useDeleteVideo(onLog, generation, onClose);
  const save = useCallback(
    () =>
      void get(id, async (file) => {
        let isHandedOver = false;
        try {
          await saveVideo(file.uri);
          isHandedOver = true;
        } finally {
          file.release(isHandedOver);
        }
      }),
    [get, id],
  );

  const target = useMemo(() => {
    const { boardName, uuid, angle, isMirror } = climb;
    if (wholeClimb && board) {
      const difficulty = climb.difficulty ?? wholeClimb.difficulty;
      return videoPostTarget({ ...wholeClimb, difficulty }, { ...board, angle }, isMirror);
    }
    const name = climb.name ?? t('card.climb');
    const { layoutId, difficulty } = climb;
    return {
      ...targetWithoutClimb({ boardName, uuid, name, angle, isMirror }, difficulty),
      ...(layoutId !== null && { layoutId }),
    };
  }, [climb, wholeClimb, board, t]);
  const justPosted = isFirst ? opened.justPosted : undefined;
  const instagram = useVideoOnInstagram(video, {
    target,
    original: justPosted?.original ?? null,
    generation,
    get,
    isAlone,
  });
  const { isSharing } = instagram;
  const { dismiss, leave, openProfile, openGym, seeAttempts } = useLeaveVideo({
    leaveClimb,
    review,
    climberId: climber?.id,
    openAttempts,
  });

  const name = climber?.displayName?.trim() || t('compare.climber');
  // One of their own that has not reached the server yet does not say whose it is.
  const me = usePartyProfile();
  const face = {
    name: climber?.displayName ?? (isMine ? me.username : null) ?? null,
    avatarUrl: climber?.avatarUrl ?? (isMine ? me.avatarUrl : null) ?? null,
  };
  const canPlay = source.kind !== 'gone' && source.kind !== 'nothing';
  const shareLink = useShareVideoLink({ video, climb: wholeClimb, board });
  // Not for one that was taken down: somebody in it may not want it seen.
  const canShare = canPlay && stage.kind !== 'taken-down' && (post !== null || seconds !== null);
  const saveIt = canPlay && isOnServer(video) ? save : null;
  const trust = useVideoTrust({
    video,
    board,
    whyFirst,
    review,
    generation,
    isActive,
    canReport: source.kind !== 'gone',
    save: saveIt,
    remove: remove.run,
    onClose,
  });
  const { open: changeBoard, ...boardChange } = useChangeBoard(video, generation, !review);
  const where = useVideoPlace(video, boardChange);
  const { board: filmedOn, namesLostBoard } = boardChange;
  useEffect(() => {
    // With the board and the log they gave it, or a page they come back to would have the old ones again.
    seen.video.current = { ...onLog, board: filmedOn, namesLostBoard };
  }, [seen, onLog, filmedOn, namesLostBoard]);
  const isSocial = isLive && source.kind !== 'gone' && !review;
  const like = useLikeVideo({ video, canLike: isSocial, isActive, leave });
  const isHidden = trust.isHidden || isGone;
  const startAt = isFirst ? opened.commentsAt : null;
  const comments = useVideoComments({ video, canComment: isSocial && !isHidden, isActive, startAt, leave });
  const menu = useVideoMenu({
    isMine,
    climberName: name,
    shareToInstagram: canShare ? instagram.share : null,
    save: saveIt,
    shareLink: isSocial ? shareLink : null,
    changeLog,
    changeBoard,
    openProfile,
    report: trust.report,
    reportClimber: trust.reportClimber,
    block: trust.block,
    takeOffWall: trust.takeOffWall,
    remove,
    seeAttempts,
  });

  const sound = hasSound(video) ? sharedSound : null;
  const isWorking = isGetting || compare.isGetting || remove.isDeleting || trust.working !== null;
  const isCovered = !isFocused || isWorking || isSharing || trust.isCovered || boardChange.isOpen || logChange.isOpen;
  const isBusy = isActive && (isWorking || isSharing || comments.open !== null);
  useEffect(() => {
    if (isBusy) {
      onBusy(true);
      return () => onBusy(false);
    }
  }, [isBusy, onBusy]);
  const hasBeenInFront = useHasBeenInFront(isFocused);
  useEffect(() => {
    if (isCovered && isActive && hasBeenInFront) {
      // Back from there, it stands where they left it.
      const { opening } = place.current();
      place.current = () => ({ opening, runs: false });
      onNews('lost');
    }
  }, [isCovered, isActive, hasBeenInFront, place, onNews]);

  const isUp = stage.kind === 'almost-live' || isLive;
  const audience = useWhoWatches(target, justPosted && isUp ? id : null, logUuid ?? post?.logUuid ?? null);
  const own = useOwnWords(video, {
    isActive,
    follow,
    seeRules: trust.seeRules,
    seeWhy: trust.seeWhy,
    receipt: justPosted ? { audience, wasInInstagram: instagram.hasOpened } : null,
  });
  const ownStill = useOwnStill(post);
  const still = useMemo(() => {
    if (ownStill) {
      return { source: ownStill };
    }
    return posterUrl ? posterOf(id, posterUrl) : null;
  }, [ownStill, posterUrl, id]);
  const line = climbLine(
    {
      ...climb,
      difficulty: climb.difficulty ?? (board?.angle === climb.angle ? (wholeClimb?.difficulty ?? null) : null),
    },
    formatGrade,
    t,
  );
  const known = useVideoClimb(climb, opened, !review);
  const seeClimbLater = useOpenClimbLaterList(dismiss, leaveClimb);
  const areWordsAway = useRef(false);
  const later = useClimbLaterOnVideo(video, {
    isWanted: !review,
    isGone: isHidden || source.kind === 'gone',
    isActive,
    isCovered: isCovered || isHidden,
    areWordsAway,
    onSeeList: seeClimbLater,
  });
  const openClimb = useOpenClimb({ known, isFromClimb: wholeClimb !== undefined, look, dismiss });

  const label = isMine ? t('card.yours') : t('card.by', { name });
  const spot = total === null ? t('pager.number', { number }) : t('pager.position', { number, total });
  const spoken = useRef('');
  spoken.current = [spot, label, climb.name, line, whoWatches, why, own?.line].filter(Boolean).join(', ');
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

  const page = () => {
    if (instagram.page) {
      return instagram.page;
    }
    if (isWorking) {
      const bar = { title: climb.name ?? t('card.yours'), subtitle: line, onClose };
      const words = remove.isDeleting ? t('player.deleting') : trust.working;
      return words ? (
        <CompareGetting {...bar} words={words} />
      ) : (
        <CompareGetting {...bar} words={t('player.getting')} onCancel={compare.isGetting ? compare.cancel : cancel} />
      );
    }

    const notice = (): StageNotice | null => {
      switch (source.kind) {
        case 'gone':
          return { words: t('player.gone') };
        case 'failed':
          return { words: t('player.notHere'), tryAgain: source.tryAgain };
        case 'nothing':
          return { words: [own?.line, own?.note].filter(Boolean).join(' '), isReadOut: true };
        default:
          return isCovered || !mayPlay ? null : 'loading';
      }
    };
    const isSaidOnStage = source.kind === 'nothing';
    // What others see of the board only matters while others see the video.
    const note = own ? own.note : (where?.note ?? why);
    const startCompare = canPlay && !review ? compare.start : null;
    const parts: PageParts = {
      label,
      size,
      still,
      onClose,
      sound,
      like: like.onDoubleTap,
      comments: comments.open,
      areWordsAway,
      names: (
        <VideoNames
          name={isMine ? t('compare.you') : name}
          face={face}
          climbName={climb.name}
          climbLine={line}
          // Right after posting the note says it.
          audience={own?.line === null ? null : whoWatches}
          onOpenClimb={openClimb}
          place={where?.place ?? null}
          gym={openGym(where?.gym)}
          line={isSaidOnStage ? null : own?.line}
          note={isSaidOnStage ? null : note}
          isWrong={own?.isWrong}
          action={own?.action}
          more={[
            ...(own?.other ? [own.other] : []),
            ...(justPosted && canShare && !instagram.hasOpened
              ? [{ title: t('yours.shareInstagram'), onPress: instagram.share }]
              : []),
          ]}
          saved={later.line}
          follow={climber && !isMine && !review ? <FollowOnVideo climber={climber} /> : null}
        />
      ),
      ...railParts(
        railLayout,
        { comments: comments.isOffered, compare: compare.isOffered, climbLater: offersClimbLater },
        {
          like: like.button,
          comments: comments.button,
          compare: startCompare ? compareButton(startCompare, t) : null,
          climbLater: later.button,
          climb: known && openClimb ? <RailClimb {...known} onPress={openClimb} /> : null,
        },
        menu,
      ),
    };
    const mayShow = mayPlay && !isCovered && !isHidden;
    // Under the sheet they report it with there is nothing to say yet.
    const noticeOfHidden = trust.isCovered ? null : { words: t('player.gone') };
    const nothing = { ...parts, still: null, menu: NO_MENU, names: null, rail: null, like: null };
    return (
      <VideoPage
        page={isHidden ? nothing : parts}
        watchable={source.kind === 'ready' && mayShow ? source.watchable : null}
        isActive={isActive}
        isNext={isNext}
        limits={limits}
        onNews={onNews}
        turns={turns}
        notice={isHidden ? noticeOfHidden : notice()}
        seconds={seconds ?? 0}
        place={place}
        look={look}
        hasControls={canPlay && !isHidden}
      />
    );
  };
  // The sheets stay where they are in the tree while the page behind them changes, or they would close.
  return (
    <>
      {page()}
      {trust.sheets}
      {comments.sheet}
      {logChange.sheet}
      {boardChange.sheet}
    </>
  );
});
