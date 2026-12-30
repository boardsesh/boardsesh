import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import { isPosting, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticSelection } from '../../lib/haptics';
import { clockSeconds, formatClock } from '../video-compare/format-clock';
import { climbLine } from '../video-compare/climb-line';
import { useSpokenTime } from '../video-post/use-spoken-time';
import { useOwnStill } from './use-own-still';
import { useVideoWords } from './use-video-words';
import {
  videoCardBadge,
  VideoCardCorner,
  VideoCardFace,
  VideoCardName,
  VideoCardTag,
  type VideoCardPicture,
  type VideoCardSize,
} from './VideoCardFace';
import { VideoRing } from './VideoRing';

/** How long the check stays after a video went live in front of them. */
const JUST_LIVE_MS = 1_500;

type HostedVideoCardProps = {
  video: ShownVideo;
  size?: VideoCardSize;
  /** See `VideoCardFace`. Only without a name on the card. */
  width?: number;
  accessibilityHint?: string;
  /**
   * What the page around it already says. On a climb the card says whose it is, and its angle when that
   * is another than the climb is open at. On a climber's own page it says which climb.
   */
  on: { page: 'climb'; angle: number; isNamedBelow?: boolean } | { page: 'climber'; isNamedBelow: boolean };
  onOpen: (video: ShownVideo) => void;
};

/** By id, because a grid gives a card that scrolled away another video, and that one was live all along. */
function useJustWentLive(id: string, isLive: boolean): boolean {
  const [liveId, setLiveId] = useState<string | null>(null);
  const last = useRef({ id, isLive });
  useEffect(() => {
    const before = last.current;
    last.current = { id, isLive };
    if (before.id !== id || before.isLive || !isLive) {
      setLiveId(null);
      return;
    }
    setLiveId(id);
    const timer = setTimeout(() => setLiveId(null), JUST_LIVE_MS);
    return () => clearTimeout(timer);
  }, [id, isLive]);
  return liveId === id;
}

/** The card of a video posted here. It opens our own player, so it is a button. */
export const HostedVideoCard = memo(function HostedVideoCard({
  video,
  size = 'default',
  width,
  on,
  onOpen,
  accessibilityHint,
}: HostedVideoCardProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const spokenTime = useSpokenTime();
  const words = useVideoWords()(video);
  const { climb, stage, isMine, climber, seconds, posterUrl, post, id } = video;
  const isLive = stage.kind === 'live';
  const justWentLive = useJustWentLive(id, isLive);

  const still = useOwnStill(post);
  const picture = useMemo<VideoCardPicture | null>(() => {
    if (still) {
      return { pictureKey: id, source: still, isMasked: true };
    }
    return posterUrl ? { pictureKey: posterUrl, ...posterOf(id, posterUrl), recyclingKey: id, isMasked: true } : null;
  }, [still, posterUrl, id]);

  const name = climber?.displayName?.trim() || t('compare.climber');
  const angleTag = on.page === 'climb' && on.angle !== climb.angle ? t('compare.angle', { angle: climb.angle }) : null;
  const onClimb = isMine ? t('card.yours') : t('card.by', { name });
  const label = [
    on.page === 'climb' ? onClimb : t('card.of', { climb: climb.name ?? t('card.climb') }),
    on.page === 'climb' ? angleTag : climbLine(climb, formatGrade, t),
    words?.spoken,
    seconds === null ? null : spokenTime(clockSeconds(seconds) * 1000),
  ];

  const open = useCallback(() => {
    hapticSelection();
    onOpen(video);
  }, [onOpen, video]);
  const badge = videoCardBadge(size);
  const renderTrailing = () => {
    switch (stage.kind) {
      case 'live':
        if (justWentLive) {
          return <VideoCardCorner at="trailing" size={size} icon="check.small" />;
        }
        return seconds === null ? null : (
          <VideoCardTag at="trailing" size={size}>
            {formatClock(seconds)}
          </VideoCardTag>
        );
      case 'failed':
        return <VideoCardCorner at="trailing" size={size} icon="warning" />;
      case 'taken-down':
        return <VideoCardCorner at="trailing" size={size} icon="visibility.off" />;
      default: {
        const isBusy = stage.kind === 'preparing' || stage.kind === 'almost-live' || stage.kind === 'elsewhere';
        return (
          <VideoCardCorner at="trailing" size={size}>
            <VideoRing size={badge} percent={isBusy ? null : (post?.percent ?? 0)} />
          </VideoCardCorner>
        );
      }
    }
  };
  const renderName = () => {
    if (on.page === 'climb') {
      if (on.isNamedBelow) {
        return null;
      }
      return <VideoCardName size={size}>{isMine ? t('compare.you') : name}</VideoCardName>;
    }
    return on.isNamedBelow || climb.name === null ? null : <VideoCardName size={size}>{climb.name}</VideoCardName>;
  };
  return (
    <VideoCardFace
      size={size}
      width={width}
      picture={picture}
      isDimmed={stage.kind === 'failed' || stage.kind === 'taken-down'}
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityHint={accessibilityHint ?? (isPosting(video) ? t('postingNow.hint') : t('card.hint'))}
    >
      {angleTag ? (
        <VideoCardTag at="leading" size={size}>
          {angleTag}
        </VideoCardTag>
      ) : null}
      {renderTrailing()}
      {renderName()}
    </VideoCardFace>
  );
});
