import { useCallback, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { playheadForBoth } from '@boardsesh/video-compare';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { CompareScrubber } from './CompareScrubber';
import { formatClock } from './format-clock';
import { SpeedButton } from './SpeedButton';
import { TransportButton } from './TransportButton';
import type { LineUp } from './use-line-up';
import { useSpokenPlace } from './use-spoken-place';

/** For both videos while lining up: plays the match, and gets close to the next move or back to an earlier one. */
export function LineUpScrubber({
  lineUp: { at, course, clashes, playhead, isPlaying, togglePlay, speed, setSpeed, seekBoth, goToMove, onHold },
}: {
  lineUp: Pick<
    LineUp,
    | 'at'
    | 'course'
    | 'clashes'
    | 'playhead'
    | 'isPlaying'
    | 'togglePlay'
    | 'speed'
    | 'setSpeed'
    | 'seekBoth'
    | 'goToMove'
    | 'onHold'
  >;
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
    <View style={styles.row}>
      <TransportButton
        // Not pause: it goes back to the match instead of holding the frame.
        icon={isPlaying ? 'stop.fill' : 'play.fill'}
        label={isPlaying ? t('lineUp.stopMatch') : t('lineUp.playMatch')}
        disabled={false}
        onPress={() => {
          hapticSelection();
          togglePlay();
        }}
      />
      <View style={styles.scrubber}>
        <CompareScrubber
          playhead={playhead}
          total={course.timeline.total}
          dots={course.dots}
          loop={null}
          elapsed={playheadForBoth(course.timeline, at)}
          onGrab={grab}
          onSeek={seek}
          onRelease={release}
          // The same as a number on a strip, which leaves an unsaved match behind.
          onDot={goToMove}
          accessibilityLabel={t('lineUp.bothVideos')}
          clashes={clashes}
          spoken={spoken}
        />
      </View>
      <SpeedButton rate={speed} onRate={setSpeed} />
    </View>
  );
}

const styles = StyleSheet.create({
  // In line with the arrows of the strips above.
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: spacing[1], paddingRight: spacing[4] },
  scrubber: { flex: 1 },
});
