import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, trimLength } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { formatClock } from '../video-compare/format-clock';
import type { EditPlayback } from './edit-playback';
import { EditStrip } from './EditStrip';
import { nudgeLeft } from './nudge-place';
import { NudgePair } from './NudgePair';
import { useControlNames } from './use-control-names';
import type { TrimTouch } from './use-trim-touch';
import type { VideoEditor } from './use-video-edit';

/** Both arrows and the words between them, until they are measured. */
const PAIR = 140;

type TrimToolsProps = {
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  /** `useTrimTouch()`, of the page that also knows about touches on the video. */
  touch: TrimTouch;
  stills: (width: number) => ReactNode;
  /** The most that can be kept. A private video may keep all of it. */
  longestMs?: number;
  /** `SoundButton`, at the end of the row. */
  sound?: ReactNode;
  /** What else there is to change, under the strip. */
  children?: ReactNode;
};

/**
 * Play and the strip with both ends. Under it is how much is kept, until a handle is touched: then that handle's
 * small steps are there, and nothing around them moves.
 */
export function TrimTools({
  clipMs,
  editor,
  playback,
  touch,
  stills,
  longestMs = LONGEST_MS,
  sound,
  children,
}: TrimToolsProps) {
  const { t } = useTranslation('video');
  const names = useControlNames();
  const { edit, move, nudge } = editor;
  const { touched, touches, held, hold, touch: pick } = touch;
  const moveHeld = useCallback<VideoEditor['move']>(
    (control, toMs, isDone) => {
      (isDone ? pick : hold)(control);
      move(control, toMs, isDone);
    },
    [move, pick, hold],
  );
  const watched = useMemo<VideoEditor>(() => ({ ...editor, move: moveHeld }), [editor, moveHeld]);
  const [strip, setStrip] = useState({ x: 0, width: 0 });
  const [room, setRoom] = useState(0);
  const [pairWidth, setPairWidth] = useState(PAIR);
  const measureStrip = useCallback(
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => setStrip({ x: layout.x, width: layout.width }),
    [],
  );
  const measureRoom = useCallback(({ nativeEvent }: LayoutChangeEvent) => setRoom(nativeEvent.layout.width), []);
  const measurePair = useCallback(({ nativeEvent }: LayoutChangeEvent) => setPairWidth(nativeEvent.layout.width), []);

  const kept = formatClock(trimLength(edit) / 1000);
  const whole = formatClock(clipMs / 1000);
  const length = kept === whole ? whole : t('post.length', { kept, whole });
  const stepping = held ? null : touched;
  const atMs = stepping === 'start' ? edit.trim.startMs : edit.trim.endMs;
  // The small steps stay where their handle was touched. If they went along with it, a second tap would miss them.
  const [placed, setPlaced] = useState({ touches, atMs });
  if (placed.touches !== touches) {
    setPlaced({ touches, atMs });
  }
  return (
    <View>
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
        <View style={styles.strip} onLayout={measureStrip}>
          <EditStrip
            clipMs={clipMs}
            editor={watched}
            playhead={playback.playhead}
            onLook={playback.look}
            touch={touch}
            names={names}
            stills={stills}
          />
        </View>
        {sound}
      </View>
      <View style={styles.under}>
        <View style={styles.room} onLayout={measureRoom}>
          {stepping ? (
            <View
              style={[styles.pair, { marginLeft: nudgeLeft(placed.atMs / clipMs, strip, room, pairWidth) }]}
              onLayout={measurePair}
              testID="small-steps"
            >
              <NudgePair control={stepping} name={names[stepping]} atMs={atMs} onNudge={nudge} />
            </View>
          ) : (
            <CompareText variant="footnote" numeric color={storyColors.secondaryLabel}>
              {clipMs > longestMs ? `${length} · ${t('post.long')}` : length}
            </CompareText>
          )}
        </View>
        {children}
      </View>
    </View>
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
      <Icon name={muted ? 'sound.off' : 'sound.on'} size={20} color={storyColors.label} maxFontSizeMultiplier={1} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  play: { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' },
  strip: { flex: 1 },
  under: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  /**
   * As high as the small steps, so the video never changes size when they come and go. With large letters what stands
   * beside it goes to a line of its own, before it covers them.
   */
  room: { flexGrow: 1, width: PAIR, minHeight: 56, justifyContent: 'center' },
  pair: { alignSelf: 'flex-start' },
  sound: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.chromeFill,
  },
});
