import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { defaultEdit } from '@boardsesh/video-edit';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { posterOf } from '../../lib/climb-videos/poster';
import { isOnServer } from '../../lib/climb-videos/shown-video';
import { usePartyProfile } from '../../providers/party-profile-provider';
import { useGetVideo } from '../climb-videos/use-get-video';
import { useOwnStill } from '../climb-videos/use-own-still';
import { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { gymPageHref } from '../gym-page/gym-page-route';
import { climbLine } from '../video-compare/climb-line';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { CompareGetting } from '../video-compare/ComparePage';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { ReelSource } from '../video-post/use-reel-share';
import { targetWithoutClimb, videoPostTarget } from '../video-post/video-post-target';
import type { PageParts } from './FeedPage';
import { FollowOnVideo } from './FollowOnVideo';
import { dropVideoToWatch, videoToWatch, type VideoToWatch } from './open-video';
import { RailClimb } from './RailClimb';
import { ShareReelStep } from './ShareReelStep';
import { useChangeBoard } from './use-change-board';
import { useClimbLaterOnVideo } from './use-climb-later-on-video';
import { useClimbSheet } from './use-climb-sheet';
import { useCompareVideo } from './use-compare-video';
import { useDeleteVideo } from './use-delete-video';
import { useOpenClimbLaterList } from './use-open-climb-later-list';
import { useOwnWords } from './use-own-words';
import { saveVideo, useShareVideoLink } from './use-share-video';
import { useVideoClimb } from './use-video-climb';
import { useVideoMenu } from './use-video-menu';
import { useVideoPlace } from './use-video-place';
import { useVideoTrust } from './use-video-trust';
import { hasSound, useWatchSource } from './use-watch-source';
import { useWatchedVideo } from './use-watched-video';
import { VideoNames } from './VideoNames';
import { VideoRail, type RailButton } from './VideoRail';
import { VideoPage } from './VideoPage';
import type { ReadPlace } from './WatchPlayer';
import type { StageNotice } from './WatchStage';

export type VideoScreenProps = { id: string | undefined; onClose: () => void };

/** One video posted here. What it is lives only as long as the app does, so an old link closes again. */
export function VideoScreen({ id, onClose }: VideoScreenProps) {
  const [toWatch] = useState(() => videoToWatch(id));
  const isGone = toWatch === null;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
    return () => {
      if (id !== undefined) {
        dropVideoToWatch(id);
      }
    };
  }, [isGone, id, onClose]);
  return toWatch ? <OpenVideo toWatch={toWatch} onClose={onClose} /> : null;
}

const NO_MENU: CompareMenuAction[] = [];

/** A file for Instagram: this phone's own, or a download that goes when this screen does. */
type ReelFile = Pick<ReelSource, 'pickedUri' | 'kept' | 'edit' | 'clipMs' | 'bytes'> & {
  release: (handedOver: boolean) => void;
};

function OpenVideo({ toWatch, onClose }: { toWatch: VideoToWatch; onClose: () => void }) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  // The account that opened it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const isTheirs = useAuthGeneration() === generation;
  useEffect(() => {
    if (!isTheirs) {
      onClose();
    }
  }, [isTheirs, onClose]);

  const { climb: wholeClimb, board, leaveClimb, whyFirst, review } = toWatch;
  const { video, follow } = useWatchedVideo(toWatch.video);
  const { id, isMine, climb, climber, stage, post, seconds, size, posterUrl } = video;
  const isLive = stage.kind === 'live';
  const source = useWatchSource(video, review?.askForLinks);

  const compare = useCompareVideo(video, generation);
  const { get, isGetting, cancel } = useGetVideo(generation);
  const remove = useDeleteVideo(video, generation, onClose);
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

  const [reel, setReel] = useState<ReelFile | null>(null);
  const isHandedOver = useRef(false);
  const markHandedOver = useCallback(() => {
    isHandedOver.current = true;
  }, []);
  useEffect(() => () => reel?.release(isHandedOver.current), [reel]);
  const closeReel = useCallback(() => setReel(null), []);
  const shareToReels = useCallback(() => {
    isHandedOver.current = false;
    if (post && !isLive) {
      const { uri, edit, clipMs, bytes, isCut } = post;
      setReel({ pickedUri: '', kept: { uri, edit, isCut }, edit, clipMs, bytes, release: () => {} });
      return;
    }
    const clipMs = (seconds ?? 0) * 1000;
    void get(id, async ({ uri, bytes, release }) =>
      setReel({ pickedUri: uri, kept: null, edit: defaultEdit(clipMs), clipMs, bytes, release }),
    );
  }, [post, isLive, seconds, get, id]);
  const target = useMemo(() => {
    const { boardName, uuid, angle, isMirror } = climb;
    if (wholeClimb && board) {
      const difficulty = climb.difficulty ?? wholeClimb.difficulty;
      return videoPostTarget({ ...wholeClimb, difficulty }, { ...board, angle }, isMirror);
    }
    const name = climb.name ?? t('card.climb');
    return targetWithoutClimb({ boardName, uuid, name, angle, isMirror }, climb.difficulty);
  }, [climb, wholeClimb, board, t]);

  const dismiss = usePlayerDismissAndWait();
  /** The player goes first: whatever comes next is under it. */
  const leaveFor = useCallback(
    async (then: () => void) => {
      if ((await dismiss()).status === 'dismissed') {
        then();
      }
    },
    [dismiss],
  );
  const climberId = climber?.id;
  const openProfile = useMemo(
    () =>
      // Without a climb under it, it was opened from that profile.
      climberId && leaveClimb
        ? () =>
            void leaveFor(() =>
              leaveClimb(() => router.push({ pathname: '/users/[userId]', params: { userId: climberId } })),
            )
        : null,
    [climberId, leaveClimb, leaveFor],
  );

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
  const canShareReel = canPlay && stage.kind !== 'taken-down' && (post !== null || seconds !== null);
  const saveIt = canPlay && isOnServer(video) ? save : null;
  const trust = useVideoTrust({
    video,
    board,
    whyFirst,
    review,
    generation,
    canReport: source.kind !== 'gone',
    save: saveIt,
    remove: remove.run,
    onClose,
  });
  const { open: changeBoard, ...boardChange } = useChangeBoard(video, generation, !review);
  const where = useVideoPlace(video, boardChange);
  const menu = useVideoMenu({
    isMine,
    climberName: name,
    shareToReels: canShareReel ? shareToReels : null,
    save: saveIt,
    shareLink: isLive && source.kind !== 'gone' && !review ? shareLink : null,
    changeBoard,
    openProfile,
    report: trust.report,
    reportClimber: trust.reportClimber,
    block: trust.block,
    takeOffWall: trust.takeOffWall,
    remove,
  });

  const [isSoundOn, setSoundOn] = useState(false);
  const toggleSound = useCallback(() => setSoundOn((isOn) => !isOn), []);
  const canHear = hasSound(video);
  const sound = useMemo(
    () => (canHear ? { isOn: isSoundOn, onToggle: toggleSound } : null),
    [canHear, isSoundOn, toggleSound],
  );

  const place = useRef<ReadPlace>(() => ({ opening: FROM_THE_START, runs: true }));
  const isWorking = isGetting || compare.isGetting || remove.isDeleting || trust.working !== null;
  const isCovered = !useIsFocused() || isWorking || reel !== null || trust.isCovered || boardChange.isOpen;
  useEffect(() => {
    if (isCovered) {
      // Back from there, it stands where they left it.
      const { opening } = place.current();
      place.current = () => ({ opening, runs: false });
    }
  }, [isCovered]);

  const own = useOwnWords(video, { follow, seeRules: trust.seeRules, seeWhy: trust.seeWhy });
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
  const known = useVideoClimb(climb, toWatch, !review);
  const seeClimbLater = useOpenClimbLaterList(dismiss, leaveClimb);
  const isSheetOpen = useRef(false);
  const later = useClimbLaterOnVideo(video, {
    isWanted: !review,
    isGone: source.kind === 'gone',
    isCovered,
    isSheetOpen,
    onSeeList: seeClimbLater,
  });
  const climbSheet = useClimbSheet({
    known,
    name: climb.name ?? '',
    line,
    place: where?.place ?? null,
    isOverClimb: wholeClimb !== undefined,
    later: later.inSheet,
    dismiss,
    onClose,
  });
  useEffect(() => {
    isSheetOpen.current = climbSheet.isOpen;
  }, [climbSheet.isOpen]);

  const page = () => {
    if (reel) {
      return (
        <ShareReelStep {...reel} target={target} generation={generation} onOpened={markHandedOver} onBack={closeReel} />
      );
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
          return isCovered ? null : 'loading';
      }
    };
    const isSaidOnStage = source.kind === 'nothing';
    // What others see of the board only matters while others see the video.
    const note = own ? own.note : where?.note;
    const startCompare = canPlay && !review ? compare.start : null;
    const railButtons: RailButton[] = [];
    if (startCompare) {
      railButtons.push({ key: 'compare', icon: 'compare', label: t('compare.title'), onPress: startCompare });
    }
    if (later.button) {
      railButtons.push(later.button);
    }
    const gym = where?.gym;
    // An admin is in the middle of a queue of reports, and would lose their place in it.
    const openGym = () => {
      if (!gym || review) {
        return null;
      }
      const push = () => router.push(gymPageHref(gym.uuid));
      return { name: gym.name, onOpen: () => void leaveFor(() => (leaveClimb ? leaveClimb(push) : push())) };
    };
    const parts: PageParts = {
      label: isMine ? t('card.yours') : t('card.by', { name }),
      size,
      still,
      menu,
      onClose,
      sound,
      names: (
        <VideoNames
          name={isMine ? t('compare.you') : name}
          face={face}
          climbName={climb.name}
          climbLine={line}
          onOpenClimb={climbSheet.open}
          place={where?.place ?? null}
          gym={openGym()}
          line={isSaidOnStage ? null : own?.line}
          note={isSaidOnStage ? null : note}
          isWrong={own?.isWrong}
          action={own?.action}
          saved={later.line}
          follow={climber && !isMine && !review ? <FollowOnVideo climber={climber} /> : null}
        />
      ),
      rail: (
        <VideoRail buttons={railButtons}>
          {known && climbSheet.open ? <RailClimb {...known} onPress={climbSheet.open} /> : null}
        </VideoRail>
      ),
    };
    const nothing = { ...parts, still: null, menu: NO_MENU, names: null, rail: null };
    return (
      <VideoPage
        page={trust.isHidden ? nothing : parts}
        watchable={source.kind === 'ready' && !isCovered && !trust.isHidden ? source.watchable : null}
        isActive
        notice={trust.isHidden ? null : notice()}
        seconds={seconds ?? 0}
        place={place}
        hasControls={canPlay && !trust.isHidden}
      />
    );
  };
  // The sheets stay where they are in the tree while the page behind them changes, or they would close.
  return (
    <>
      {page()}
      {trust.sheets}
      {climbSheet.sheet}
      {boardChange.sheet}
    </>
  );
}
