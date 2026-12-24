import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { defaultEdit } from '@boardsesh/video-edit';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { posterOf } from '../../lib/climb-videos/poster';
import { usePartyProfile } from '../../providers/party-profile-provider';
import { useGetVideo } from '../climb-videos/use-get-video';
import { useOwnStill } from '../climb-videos/use-own-still';
import { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { climbLine } from '../video-compare/climb-line';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { CompareGetting } from '../video-compare/ComparePage';
import type { ReelSource } from '../video-post/use-reel-share';
import { targetWithoutClimb, videoPostTarget } from '../video-post/video-post-target';
import { IdlePlayer } from './IdlePlayer';
import { dropVideoToWatch, videoToWatch, type VideoToWatch } from './open-video';
import { ShareReelStep } from './ShareReelStep';
import { useCompareVideo } from './use-compare-video';
import { useDeleteVideo } from './use-delete-video';
import { useOwnWords } from './use-own-words';
import { saveVideo, useShareVideoLink } from './use-share-video';
import { useVideoMenu } from './use-video-menu';
import { hasSound, useWatchSource } from './use-watch-source';
import { useWatchedVideo } from './use-watched-video';
import { WatchPage } from './WatchPage';
import { WatchPlayer, type ReadPlace } from './WatchPlayer';
import type { StageNotice } from './WatchStage';
import { WhoseVideo } from './WhoseVideo';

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

/** A file for Instagram: this phone's own, or a download that goes when this screen does. */
type ReelFile = Pick<ReelSource, 'pickedUri' | 'keptUri' | 'edit' | 'clipMs' | 'bytes'> & {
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

  const { climb: wholeClimb, board, onOpenClimberProfile } = toWatch;
  const { video, follow } = useWatchedVideo(toWatch.video);
  const { id, isMine, climb, climber, stage, post, seconds, posterUrl } = video;
  const isLive = stage.kind === 'live';
  const source = useWatchSource(video);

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
      const { uri, edit, clipMs, bytes } = post;
      setReel({ pickedUri: '', keptUri: uri, edit, clipMs, bytes, release: () => {} });
      return;
    }
    const clipMs = (seconds ?? 0) * 1000;
    void get(id, async ({ uri, bytes, release }) =>
      setReel({ pickedUri: uri, keptUri: null, edit: defaultEdit(clipMs), clipMs, bytes, release }),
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
  const climberId = climber?.id;
  const openProfile = useMemo(() => {
    if (!climberId || !onOpenClimberProfile) {
      return null;
    }
    const leave = async () => {
      if ((await dismiss()).status === 'dismissed') {
        onOpenClimberProfile(climberId);
      }
    };
    return () => void leave();
  }, [climberId, onOpenClimberProfile, dismiss]);

  const name = climber?.displayName?.trim() || t('compare.climber');
  // One of their own that has not reached the server yet does not say whose it is.
  const me = usePartyProfile();
  const face = {
    name: climber?.displayName ?? (isMine ? me.username : null) ?? null,
    avatarUrl: climber?.avatarUrl ?? (isMine ? me.avatarUrl : null) ?? null,
  };
  const canPlay = source.kind !== 'gone' && source.kind !== 'nothing';
  const shareLink = useShareVideoLink({ video, climb: wholeClimb, board });
  const menu = useVideoMenu({
    isMine,
    climberName: name,
    shareToReels: canPlay && (post !== null || seconds !== null) ? shareToReels : null,
    save: canPlay && isLive ? save : null,
    shareLink: isLive && source.kind !== 'gone' ? shareLink : null,
    openProfile,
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
  const [visit, setVisit] = useState(0);
  const reopen = useCallback(() => setVisit((last) => last + 1), []);
  const isWorking = isGetting || compare.isGetting || remove.isDeleting;
  const isCovered = !useIsFocused() || isWorking || reel !== null;
  useEffect(() => {
    if (isCovered) {
      // Back from there, it stands where they left it.
      const { opening } = place.current();
      place.current = () => ({ opening, runs: false });
    }
  }, [isCovered]);

  const own = useOwnWords(video, follow);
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
  const bar = { title: climb.name ?? t('card.yours'), subtitle: line, menu, onClose };

  if (reel) {
    return (
      <ShareReelStep {...reel} target={target} generation={generation} onOpened={markHandedOver} onBack={closeReel} />
    );
  }
  if (isWorking) {
    return remove.isDeleting ? (
      <CompareGetting {...bar} words={t('player.deleting')} />
    ) : (
      <CompareGetting {...bar} words={t('player.getting')} onCancel={compare.isGetting ? compare.cancel : cancel} />
    );
  }

  const label = isMine ? t('card.yours') : t('card.by', { name });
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
  const action = () => {
    if (own?.action) {
      return own.action;
    }
    return compare.start && canPlay
      ? { title: t('compare.title'), icon: 'compare' as const, onPress: compare.start }
      : null;
  };
  const whose = (
    <WhoseVideo
      name={isMine ? t('compare.you') : name}
      face={face}
      line={isSaidOnStage ? null : own?.line}
      note={isSaidOnStage ? null : own?.note}
      isWrong={own?.isWrong}
      action={action()}
    />
  );
  return (
    <WatchPage {...bar}>
      {source.kind === 'ready' && !isCovered ? (
        <WatchPlayer
          key={`${source.watchable.key}-${visit}`}
          watchable={source.watchable}
          label={label}
          still={still}
          sound={sound}
          place={place}
          onLost={reopen}
        >
          {whose}
        </WatchPlayer>
      ) : (
        <IdlePlayer
          label={label}
          still={still}
          notice={notice()}
          seconds={seconds ?? 0}
          sound={sound}
          place={place}
          hasControls={canPlay}
        >
          {whose}
        </IdlePlayer>
      )}
    </WatchPage>
  );
}
