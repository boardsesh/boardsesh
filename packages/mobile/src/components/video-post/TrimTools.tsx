import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, trimLength, type TrimHandle } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import type { EditPlayback } from './edit-playback';
import { EditStrip } from './EditStrip';
import { NudgePair } from './NudgePair';
import { useControlNames } from './StripNudges';
import type { VideoEditor } from './use-video-edit';

type TrimToolsProps = {
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  stills: (width: number) => ReactNode;
  /** What else there is to change, beside the small steps. */
  children?: ReactNode;
};

/** Play, the strip with both ends, and one pair of small steps, for whichever end they had last. */
export function TrimTools({ clipMs, editor, playback, stills, children }: TrimToolsProps) {
  const { t } = useTranslation('video');
  const names = useControlNames();
  const [touched, setTouched] = useState<TrimHandle>('end');
  const { edit, move, nudge } = editor;
  const watched = useMemo<VideoEditor>(() => {
    const touch = (control: Parameters<typeof move>[0]) => {
      if (control !== 'cover') {
        setTouched(control);
      }
    };
    return {
      ...editor,
      move: (control, toMs, isDone) => {
        touch(control);
        move(control, toMs, isDone);
      },
      // How a screen reader moves one.
      nudge: (control, byMs) => {
        touch(control);
        nudge(control, byMs);
      },
    };
  }, [editor, move, nudge]);
  const kept = formatClock(trimLength(edit) / 1000);
  return (
    <>
      <View style={styles.row}>
        <PressableSurface
          onPress={playback.toggle}
          disabled={!playback.canPlay}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={playback.isPlaying ? t('compare.pause') : t('compare.play')}
          style={styles.play}
        >
          <Icon
            name={playback.isPlaying ? 'pause.fill' : 'play.fill'}
            size={24}
            color={storyColors.label}
            maxFontSizeMultiplier={1}
          />
        </PressableSurface>
        <EditStrip
          clipMs={clipMs}
          tool="trim"
          editor={watched}
          playhead={playback.playhead}
          onLook={playback.look}
          names={names}
          stills={stills}
        />
      </View>
      <View style={styles.tools}>
        <NudgePair
          control={touched}
          name={names[touched]}
          atMs={touched === 'start' ? edit.trim.startMs : edit.trim.endMs}
          onNudge={nudge}
        />
        <View style={styles.others}>{children}</View>
      </View>
      {clipMs > LONGEST_MS ? (
        <Text variant="footnote" numeric color={storyColors.secondaryLabel}>
          {`${t('post.length', { kept, whole: formatClock(clipMs / 1000) })} · ${t('post.long')}`}
        </Text>
      ) : null}
    </>
  );
}

/** Whether the video goes out with its sound. It never does by itself. */
export function SoundButton({ editor }: { editor: Pick<VideoEditor, 'edit' | 'toggleSound'> }) {
  const { t } = useTranslation('video');
  const { muted } = editor.edit;
  return (
    <PressableSurface
      onPress={() => {
        hapticSelection();
        editor.toggleSound();
      }}
      feedback="opacity"
      accessibilityRole="switch"
      accessibilityLabel={t('post.sound')}
      accessibilityState={{ checked: !muted }}
      style={styles.sound}
    >
      <Icon name={muted ? 'sound.off' : 'sound.on'} size={20} color={storyColors.label} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  play: { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  others: { flexDirection: 'row', gap: spacing[2] },
  sound: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.chromeFill,
  },
});
