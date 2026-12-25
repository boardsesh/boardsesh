import { memo, useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { runOnJS, useAnimatedReaction, type SharedValue } from 'react-native-reanimated';
import { trimLength } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { formatClock } from '../video-compare/format-clock';
import type { EditPlayback } from '../video-post/EditPanel';
import type { VideoEditor } from '../video-post/use-video-edit';
import { EditorIconButton } from './EditorIconButton';

type EditorTransportProps = {
  editor: VideoEditor;
  playback: EditPlayback;
  /** The board before the video counts along: this long, or 0 where it doesn't show. */
  cardMs: number;
  onUndo: () => void;
  onRedo: () => void;
};

/** Whole seconds since the start of what is kept, or of the board before it. React hears of it once a second, not on every frame. */
function useElapsed(playhead: SharedValue<number>, start: SharedValue<number>, cardMs: number): number {
  const [elapsed, setElapsed] = useState(0);
  useAnimatedReaction(
    () => Math.max(0, Math.floor((playhead.value - start.value + cardMs) / 1000)),
    (now, before) => {
      if (now !== before) {
        runOnJS(setElapsed)(now);
      }
    },
  );
  return elapsed;
}

/** Play, where the video is, undo and redo, and the sound. The same on every tab. */
export const EditorTransport = memo(function EditorTransport({
  editor,
  playback,
  cardMs,
  onUndo,
  onRedo,
}: EditorTransportProps) {
  const { t } = useTranslation('video');
  const { edit, places, toggleSound, canUndo, canRedo } = editor;
  const { isPlaying, canPlay, playhead, toggle } = playback;
  const elapsed = useElapsed(playhead, places.start, cardMs);
  const pressSound = useCallback(() => {
    hapticSelection();
    toggleSound();
  }, [toggleSound]);
  return (
    <View style={styles.row}>
      <View style={[styles.side, styles.leading]}>
        <EditorIconButton
          icon={isPlaying ? 'pause.fill' : 'play.fill'}
          label={isPlaying ? t('compare.pause') : t('compare.play')}
          disabled={!canPlay}
          onPress={toggle}
        />
      </View>
      <CompareText variant="subheadline" numeric color={storyColors.label} numberOfLines={1}>
        {`${formatClock(elapsed)} / ${formatClock((trimLength(edit) + cardMs) / 1000)}`}
      </CompareText>
      <View style={[styles.side, styles.trailing]}>
        <View style={styles.pair}>
          <EditorIconButton icon="undo" label={t('editor.undo')} disabled={!canUndo} onPress={onUndo} />
          <EditorIconButton icon="redo" label={t('editor.redo')} disabled={!canRedo} onPress={onRedo} />
        </View>
        <PressableSurface
          onPress={pressSound}
          feedback="opacity"
          accessibilityRole="switch"
          accessibilityLabel={t('post.sound')}
          accessibilityState={{ checked: !edit.muted }}
          style={styles.sound}
        >
          <Icon
            name={edit.muted ? 'sound.off' : 'sound.on'}
            size={22}
            color={storyColors.label}
            maxFontSizeMultiplier={1}
          />
        </PressableSurface>
      </View>
    </View>
  );
});

const BUTTON = 44;

const styles = StyleSheet.create({
  row: { minHeight: BUTTON, flexDirection: 'row', alignItems: 'center' },
  // Both sides take the room of the three buttons, so the time stays in the middle. When large text leaves
  // too little for that, the side with one button gives way, and the buttons never lie over the time.
  side: { flexGrow: 1, flexBasis: 3 * BUTTON, flexDirection: 'row' },
  leading: { flexShrink: 1, minWidth: BUTTON },
  trailing: { flexShrink: 0, justifyContent: 'flex-end' },
  pair: { flexDirection: 'row', borderRadius: 22, backgroundColor: storyColors.chromeFill },
  sound: { width: BUTTON, height: BUTTON, alignItems: 'center', justifyContent: 'center' },
});
