import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { FRAME_SECONDS } from '../video-compare/frames';
import type { Rect } from '../video-compare/stage-layout';
import { TransportButton } from '../video-compare/TransportButton';
import { overVideo } from './over-video';
import { CONTROLS, CONTROLS_GAP } from './page-layout';
import { ENTERING, SpeedBar, SpeedChip } from './SpeedBar';
import { useFade } from './use-fade';

type StudyControlsProps = {
  /** Too narrow for all of it in one row, this is two rows high. */
  place: Rect;
  /** For taking a move apart: a frame back or on, and the loop. */
  hasTools: boolean;
  /** All speeds, and not only the button with the one there is. */
  hasSpeeds: boolean;
  /** A tap on the footage plays and pauses. With a screen reader there is a button for it. */
  hasPlay: boolean;
  isPaused: boolean;
  rate: number;
  looping: boolean;
  /** Under a finger that holds or drags there is only footage. */
  isAway: boolean;
  disabled: boolean;
  onToggle: () => void;
  onNudge: (seconds: number) => void;
  onLoop: () => void;
  onRate: (rate: number) => void;
  onOpen: () => void;
};

/**
 * On the video at the bottom, from the trailing side: the speed there is, or everything to take a move apart. It
 * stands beside the footage and not in it, so a finger on it is never a tap, a hold or a drag on the video.
 */
export const StudyControls = memo(function StudyControls({
  place,
  hasTools,
  hasSpeeds,
  hasPlay,
  isPaused,
  rate,
  looping,
  isAway,
  disabled,
  onToggle,
  onNudge,
  onLoop,
  onRate,
  onOpen,
}: StudyControlsProps) {
  const { t } = useTranslation('video');
  const fadeStyle = useFade(isAway);
  return (
    <Animated.View
      style={[
        styles.controls,
        place,
        place.height > CONTROLS ? styles.twoRows : null,
        isAway || disabled ? styles.untouchable : null,
        fadeStyle,
      ]}
      testID="study-controls"
    >
      {hasTools ? (
        <Animated.View entering={ENTERING} style={[styles.tools, overVideo.capsule]}>
          {hasPlay ? (
            <TransportButton
              icon={isPaused ? 'play.fill' : 'pause.fill'}
              label={isPaused ? t('compare.play') : t('compare.pause')}
              disabled={disabled}
              onPress={onToggle}
            />
          ) : null}
          <TransportButton
            icon="frame.back"
            label={t('compare.frameBack')}
            disabled={disabled}
            onPress={() => onNudge(-FRAME_SECONDS)}
          />
          <TransportButton
            icon="frame.forward"
            label={t('compare.frameForward')}
            disabled={disabled}
            onPress={() => onNudge(FRAME_SECONDS)}
          />
          <TransportButton
            icon="repeat"
            label={t('compare.loop')}
            selected={looping}
            disabled={disabled}
            onPress={() => {
              hapticSelection();
              onLoop();
            }}
          />
        </Animated.View>
      ) : null}
      {hasSpeeds ? (
        <SpeedBar rate={rate} disabled={disabled} onRate={onRate} />
      ) : (
        <SpeedChip rate={rate} disabled={disabled} onPress={onOpen} />
      )}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  controls: {
    position: 'absolute',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: CONTROLS_GAP,
    pointerEvents: 'box-none',
  },
  twoRows: { flexDirection: 'column', alignItems: 'flex-end' },
  untouchable: { pointerEvents: 'none' },
  tools: { height: CONTROLS, borderRadius: CONTROLS / 2 },
});
