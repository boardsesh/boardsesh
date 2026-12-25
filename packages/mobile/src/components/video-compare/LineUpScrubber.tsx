import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { playheadForBoth } from '@boardsesh/video-compare';
import { CompareScrubber } from './CompareScrubber';
import type { LineUp } from './use-line-up';

/** Moves both videos while lining up, to get close to the next move or back to an earlier one. */
export function LineUpScrubber({
  lineUp: { at, course, playhead, seekBoth, onHold },
}: {
  lineUp: Pick<LineUp, 'at' | 'course' | 'playhead' | 'seekBoth' | 'onHold'>;
}) {
  const { t } = useTranslation('video');
  const grab = useCallback(() => onHold(true), [onHold]);
  const release = useCallback(() => onHold(false), [onHold]);
  return (
    <CompareScrubber
      playhead={playhead}
      total={course.timeline.total}
      dots={course.dots}
      loop={null}
      elapsed={playheadForBoth(course.timeline, at)}
      onGrab={grab}
      onSeek={seekBoth}
      onRelease={release}
      accessibilityLabel={t('lineUp.bothVideos')}
      numbered
    />
  );
}
