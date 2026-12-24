import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';
import { coverTime, LONGEST_MS, trimLength, type EditControl } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { SegmentedControl } from '../SegmentedControl';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { EditStrip } from './EditStrip';
import { NudgePair } from './NudgePair';
import type { StripTool } from './strip-grab';
import type { VideoEditor } from './use-video-edit';

export type EditPlayback = {
  isPlaying: boolean;
  /** Not when this phone can't play the video. It can still be posted. */
  canPlay: boolean;
  playhead: SharedValue<number>;
  toggle: () => void;
  look: (atMs: number, isDone: boolean) => void;
};

type EditPanelProps = {
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  stills: (width: number) => ReactNode;
};

/** Trim, sound and cover, under the video. */
export const EditPanel = memo(function EditPanel({ clipMs, editor, playback, stills }: EditPanelProps) {
  const { t } = useTranslation('video');
  const [tool, setTool] = useState<StripTool>('trim');
  const { edit, nudge, toggleSound } = editor;
  const { isPlaying, canPlay, playhead, toggle, look } = playback;
  const names = useMemo<Record<EditControl, string>>(
    () => ({ start: t('post.start'), end: t('post.end'), cover: t('post.cover') }),
    [t],
  );
  const pickTool = useCallback(
    (next: StripTool) => {
      setTool(next);
      // Shows what is about to be moved.
      look(next === 'cover' ? coverTime(edit) : edit.trim.startMs, true);
    },
    [look, edit],
  );
  const pressSound = useCallback(() => {
    hapticSelection();
    toggleSound();
  }, [toggleSound]);
  const { startMs, endMs } = edit.trim;
  return (
    <View style={styles.panel}>
      <SegmentedControl<StripTool>
        accessibilityLabel={t('post.tools')}
        options={[
          { key: 'trim', label: t('post.trim') },
          { key: 'cover', label: t('post.cover') },
        ]}
        selectedKey={tool}
        onSelect={pickTool}
      />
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
          tool={tool}
          editor={editor}
          playhead={playhead}
          onLook={look}
          names={names}
          stills={stills}
        />
      </View>
      <View style={styles.nudges}>
        {tool === 'trim' ? (
          <>
            <NudgePair control="start" name={names.start} atMs={startMs} onNudge={nudge} />
            <NudgePair control="end" name={names.end} atMs={endMs} onNudge={nudge} />
          </>
        ) : (
          <NudgePair control="cover" name={names.cover} atMs={coverTime(edit)} onNudge={nudge} />
        )}
      </View>
      {tool === 'trim' ? (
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
          <PressableSurface
            onPress={pressSound}
            feedback="opacity"
            accessibilityRole="switch"
            accessibilityLabel={t('post.sound')}
            accessibilityState={{ checked: !edit.muted }}
            style={styles.sound}
          >
            <Icon name={edit.muted ? 'sound.off' : 'sound.on'} size={16} color={storyColors.label} />
            <Text variant="subheadline" color={storyColors.label}>
              {edit.muted ? t('post.soundOff') : t('post.soundOn')}
            </Text>
          </PressableSurface>
        </View>
      ) : (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('post.coverNote')}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  panel: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], marginTop: spacing[1] },
  play: { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' },
  nudges: { flexDirection: 'row', justifyContent: 'space-around' },
  length: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing[3],
  },
  words: { flexShrink: 1 },
  sound: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    borderRadius: 22,
    backgroundColor: storyColors.chromeFill,
  },
});
