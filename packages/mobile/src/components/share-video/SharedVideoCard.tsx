import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { formatClock } from '../video-compare/format-clock';
import { useSpokenTime } from '../video-post/use-spoken-time';
import { VideoCard } from '../which-climb/VideoCard';

type SharedVideoCardProps = {
  /** Its first frame. */
  still: ReactNode;
  seconds: number;
  /** Null when the file does not say. */
  filmedMs: number | null;
};

/** The video they shared, so they can see which one they are choosing a climb for. */
export function SharedVideoCard({ still, seconds, filmedMs }: SharedVideoCardProps) {
  const { t } = useTranslation('video');
  const spokenTime = useSpokenTime();
  // Another phone's clock can be a few minutes ahead of this one, and nothing was filmed in the future.
  const shown = filmedMs === null ? null : new Date(Math.min(filmedMs, nowMs())).toISOString();
  const filmed = shown === null ? null : t('share.filmed', { when: formatRelativeTime(shown) });
  const said = [t('card.yours'), filmed, spokenTime(Math.round(seconds) * 1000)];
  return (
    <VideoCard
      still={still}
      title={t('card.yours')}
      line={[filmed, formatClock(seconds)].filter(Boolean).join(' · ')}
      accessibilityLabel={said.filter(Boolean).join(', ')}
    />
  );
}
