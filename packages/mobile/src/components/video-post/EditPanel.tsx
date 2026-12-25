import { memo, useCallback, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';
import { LONGEST_MS, trimLength } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { EditStrip } from './EditStrip';
import { StripNudges, useControlNames } from './StripNudges';
import type { VideoEditor } from './use-video-edit';

export type EditPlayback = {
  isPlaying: boolean;
  /** Not when this phone can't play the video. It can still be posted. */
  canPlay: boolean;
  playhead: SharedValue<number>;
  toggle: () => void;
  /** In front of the trim is the board before the video, while that shows. */
  look: (atMs: number, isDone: boolean) => void;
  /** Whether a board that goes before the video plays along. */
  showCard: (isOn: boolean) => void;
};

type EditPanelProps = {
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  stills: (width: number) => ReactNode;
  /** To stickers, text, layout and cover. Null when there is nothing more to change. */
  onEdit: (() => void) | null;
};

/** Trim and sound, under the video. The editor has the rest. */
export const EditPanel = memo(function EditPanel({ clipMs, editor, playback, stills, onEdit }: EditPanelProps) {
  const { t } = useTranslation('video');
  const names = useControlNames();
  const { edit, toggleSound } = editor;
  const { isPlaying, canPlay, playhead, toggle, look } = playback;
  const pressSound = useCallback(() => {
    hapticSelection();
    toggleSound();
  }, [toggleSound]);
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <PressableSurface
          onPress={toggle}
          disabled={!canPlay}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? t('compare.pause') : t('compare.play')}
          style={styles.play}
        >
          <Icon
            name={isPlaying ? 'pause.fill' : 'play.fill'}
            size={24}
            color={storyColors.label}
            maxFontSizeMultiplier={1}
          />
        </PressableSurface>
        <EditStrip
          clipMs={clipMs}
          tool="trim"
          editor={editor}
          playhead={playhead}
          onLook={look}
          names={names}
          stills={stills}
        />
      </View>
      <StripNudges tool="trim" editor={editor} />
      <View style={styles.length}>
        <View style={styles.words}>
          <Text variant="subheadline" numeric color={storyColors.label}>
            {t('post.length', { kept: formatClock(trimLength(edit) / 1000), whole: formatClock(clipMs / 1000) })}
          </Text>
          {clipMs > LONGEST_MS ? (
            <Text variant="footnote" color={storyColors.secondaryLabel}>
              {t('post.long')}
            </Text>
          ) : null}
        </View>
        <View style={styles.pills}>
          <Pill
            icon={edit.muted ? 'sound.off' : 'sound.on'}
            words={edit.muted ? t('post.soundOff') : t('post.soundOn')}
            onPress={pressSound}
            accessibilityRole="switch"
            accessibilityLabel={t('post.sound')}
            accessibilityState={{ checked: !edit.muted }}
          />
          {onEdit ? <Pill icon="view.options" words={t('editor.title')} onPress={onEdit} /> : null}
        </View>
      </View>
    </View>
  );
});

type PillProps = Pick<
  ComponentProps<typeof PressableSurface>,
  'accessibilityLabel' | 'accessibilityRole' | 'accessibilityState'
> & { icon: IconName; words: string; onPress: () => void };

const Pill = ({ icon, words, onPress, ...accessibility }: PillProps) => (
  <PressableSurface
    onPress={onPress}
    feedback="opacity"
    accessibilityRole="button"
    accessibilityLabel={words}
    {...accessibility}
    style={styles.pill}
  >
    <Icon name={icon} size={16} color={storyColors.label} />
    <Text variant="subheadline" color={storyColors.label}>
      {words}
    </Text>
  </PressableSurface>
);

const styles = StyleSheet.create({
  panel: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  play: { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' },
  length: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  words: { flexShrink: 1 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  pill: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    borderRadius: 22,
    backgroundColor: storyColors.chromeFill,
  },
});
