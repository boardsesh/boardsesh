import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, trimLength, type EditControl } from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import type { SheetTopBarTrailing } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { BoardRow, type BoardRowProps } from './BoardRow';
import type { EditPlayback } from './EditPanel';
import { EditPill } from './EditPill';
import { EditStrip } from './EditStrip';
import { LogRow, NewLogStatus, NewLogTries, type LogRowProps, type NewLogFormProps } from './LogRow';
import { NudgePair } from './NudgePair';
import { PostPage } from './PostPage';
import { useControlNames } from './StripNudges';
import type { VideoEditor } from './use-video-edit';

export type PostSendViewProps = {
  climbName: string;
  /** Grade and angle. Behind the step, so it is the name that gets cut. */
  climbLine: string | null;
  /** Which one of several sends, or null for one. */
  step: { index: number; total: number; onLeaveOut: () => void } | null;
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  video: ReactNode;
  stills: (width: number) => ReactNode;
  log: LogRowProps;
  /** How it went, for a log that is made when this is posted. */
  newLog: NewLogFormProps | null;
  /** Null when there is no board to name. */
  board: BoardRowProps | null;
  /** The log and the board in one row, which leaves more room for the video. Null for a row each. */
  together: { title: string; line: string; onPress: () => void } | null;
  onCrop: () => void;
  onCancel: () => void;
  /** Post, Next, or Post for all of them on the last one. */
  onward: Pick<SheetTopBarTrailing, 'kind' | 'label' | 'onPress'>;
};

/** The one screen between a send on video and everybody else: trim, sound, crop, and where it goes. */
export function PostSendView({
  climbName,
  climbLine,
  step,
  clipMs,
  editor,
  playback,
  video,
  stills,
  log,
  newLog,
  board,
  together,
  onCrop,
  onCancel,
  onward,
}: PostSendViewProps) {
  const { t } = useTranslation('video');
  const names = useControlNames();
  const [touched, setTouched] = useState<EditControl>('end');
  const { edit, move, nudge, toggleSound } = editor;
  // The small steps are for whichever end they had last.
  const watched = useMemo<VideoEditor>(
    () => ({
      ...editor,
      move: (control, toMs, isDone) => {
        setTouched(control);
        move(control, toMs, isDone);
      },
    }),
    [editor, move],
  );
  const kept = formatClock(trimLength(edit) / 1000);
  return (
    <PostPage
      bar={{
        title: climbName,
        subtitle: [step && t('yours.step', step), climbLine].filter(Boolean).join(' · ') || undefined,
        leading: { kind: 'cancel', onPress: onCancel },
        trailing: { prominent: true, ...onward },
      }}
    >
      <View style={styles.video}>{video}</View>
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
        <View style={styles.pills}>
          <PressableSurface
            onPress={() => {
              hapticSelection();
              toggleSound();
            }}
            feedback="opacity"
            accessibilityRole="switch"
            accessibilityLabel={t('post.sound')}
            accessibilityState={{ checked: !edit.muted }}
            style={styles.sound}
          >
            <Icon name={edit.muted ? 'sound.off' : 'sound.on'} size={20} color={storyColors.label} />
          </PressableSurface>
          <EditPill icon="crop" words={t('crop.title')} onPress={onCrop} />
        </View>
      </View>
      {clipMs > LONGEST_MS ? (
        <Text variant="footnote" numeric color={storyColors.secondaryLabel}>
          {`${t('post.length', { kept, whole: formatClock(clipMs / 1000) })} · ${t('post.long')}`}
        </Text>
      ) : null}
      {together ? (
        <InsetGroupedList separatorInset="gutter">
          <TogetherRow {...together} />
        </InsetGroupedList>
      ) : (
        <InsetGroupedList>
          <LogRow {...log} />
          {newLog ? <NewLogStatus {...newLog} /> : null}
          {newLog && newLog.form.status !== 'flash' ? <NewLogTries {...newLog} /> : null}
          {board ? <BoardRow {...board} /> : null}
        </InsetGroupedList>
      )}
      {step ? (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow label={t('yours.leaveOut')} onPress={step.onLeaveOut} />
        </InsetGroupedList>
      ) : null}
    </PostPage>
  );
}

function TogetherRow({ title, line, onPress }: NonNullable<PostSendViewProps['together']>) {
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${line}`}
      style={styles.together}
    >
      <View style={styles.togetherWords}>
        <Text variant="body" color={storyColors.label}>
          {title}
        </Text>
        <Text variant="subheadline" color={storyColors.secondaryLabel}>
          {line}
        </Text>
      </View>
      <Icon name="chevron.right" size={16} color={storyColors.tertiaryLabel} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  // Takes the room the rest leaves, and scrolls away with it when that is too little to see anything.
  video: { flexGrow: 1, flexShrink: 0, flexBasis: 240 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  play: { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  pills: { flexDirection: 'row', gap: spacing[2] },
  sound: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.chromeFill,
  },
  together: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 56,
  },
  togetherWords: { flex: 1, minWidth: 0, gap: 2 },
});
