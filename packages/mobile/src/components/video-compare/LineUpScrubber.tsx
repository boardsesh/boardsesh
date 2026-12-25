import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { playheadForBoth } from '@boardsesh/video-compare';
import { CompareScrubber } from './CompareScrubber';
import { formatClock } from './format-clock';
import type { LineUp } from './use-line-up';
import { useSpokenPlace } from './use-spoken-place';

/** Moves both videos while lining up, to get close to the next move or back to an earlier one. */
export function LineUpScrubber({
  lineUp: { at, course, clashes, playhead, seekBoth, onHold },
}: {
  lineUp: Pick<LineUp, 'at' | 'course' | 'clashes' | 'playhead' | 'seekBoth' | 'onHold'>;
}) {
  const { t } = useTranslation('video');
  const sought = useRef<number | null>(null);
  const seek = useCallback(
    (to: number) => {
      sought.current = to;
      seekBoth(to);
    },
    [seekBoth],
  );
  const grab = useCallback(() => {
    sought.current = null;
    onHold.both(true);
  }, [onHold]);
  const release = useCallback(() => {
    onHold.both(false);
    // Again: on iOS a held player skips a seek to where the last drag took it.
    if (sought.current !== null) {
      seekBoth(sought.current);
    }
  }, [onHold, seekBoth]);
  const spoken = useSpokenPlace(course.dots, formatClock);
  return (
    <CompareScrubber
      playhead={playhead}
      total={course.timeline.total}
      dots={course.dots}
      loop={null}
      elapsed={playheadForBoth(course.timeline, at)}
      onGrab={grab}
      onSeek={seek}
      onRelease={release}
      accessibilityLabel={t('lineUp.bothVideos')}
      clashes={clashes}
      spoken={spoken}
    />
  );
}
