import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TrimHandle } from '@boardsesh/video-edit';
import { cardCorners, spacing } from '../../theme/tokens';
import { isLargeText } from '../attempts/review-metrics';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import { ShelfDismissButton } from '../ShelfDismissButton';
import type { SheetTopBarLeading, SheetTopBarTrailing } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { EditPlayback } from './edit-playback';
import { EditPill } from './EditPill';
import { LogAndBoardRow, type LogAndBoardRowProps } from './LogAndBoardRow';
import { NewLogStatus, NewLogTries, type NewLogFormProps } from './NewLogForm';
import { PostPage } from './PostPage';
import { SoundButton, TrimTools } from './TrimTools';
import { useTrimTouch } from './use-trim-touch';
import { useStepWords, type PostStepOf } from './use-step-words';
import type { VideoEditor } from './use-video-edit';

export type PostSendViewProps = {
  climbName: string;
  /** Grade and angle. */
  climbLine: string | null;
  /** Which one of several sends, or null for one. */
  step: PostStepOf | null;
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  video: ReactNode;
  stills: (width: number) => ReactNode;
  /** What it goes on, who can watch because of that, and where it was. */
  place: Omit<LogAndBoardRowProps, 'disabled'>;
  /** How it went, for a log that is made when this is posted. */
  newLog: NewLogFormProps | null;
  /** The question about it is up, or it is posted and this closes. Nothing can be changed meanwhile. */
  isPosting?: boolean;
  problem?: string | null;
  /** Why it needs a look before it goes up. Gives way to a problem. */
  look?: string | null;
  /** Present while the original footage reminder is visible. */
  onDismissTitle?: () => void;
  /** What to know about this video, under everything else. */
  notes?: ReactNode;
  /** Null when there is nothing to crop: an upright video without the pixels for a zoom. */
  onCrop: (() => void) | null;
  /** The handle whose small steps are there from the start. */
  opensOn?: TrimHandle;
  /** Back for the second of several. */
  leading: Pick<SheetTopBarLeading, 'kind' | 'onPress' | 'disabled'>;
  /** Post, Next, or Post for all of them on the last one. */
  onward: Pick<SheetTopBarTrailing, 'kind' | 'label' | 'onPress' | 'disabled'>;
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
  place,
  newLog,
  isPosting = false,
  problem = null,
  look = null,
  onDismissTitle,
  notes,
  onCrop,
  opensOn,
  leading,
  onward,
}: PostSendViewProps) {
  const { t } = useTranslation('video');
  const touch = useTrimTouch(playback.isPlaying, opensOn);
  const stepWords = useStepWords(step);
  const { height, fontScale } = useWindowDimensions();
  // The page scrolls with large text, so the video can have more of the screen instead of what is left of it.
  const room = isLargeText(fontScale) ? Math.max(VIDEO_HEIGHT, Math.round(height * 0.4)) : VIDEO_HEIGHT;
  return (
    <PostPage
      bar={{
        title: climbName,
        leading,
        trailing: { prominent: true, loading: isPosting, ...onward },
      }}
      about={[climbLine, [stepWords, problem ? null : look].filter(Boolean).join(' · ')]}
      status={
        <ReadableColumn>
          <View style={styles.problem}>
            <InlineSheetError message={problem} visible scope="post" />
          </View>
        </ReadableColumn>
      }
      isHeld={isPosting}
    >
      {onDismissTitle ? (
        <View style={styles.reminder}>
          <View style={styles.words} accessible accessibilityLiveRegion="polite">
            <Text variant="subheadline" emphasized color={storyColors.label}>
              {t('post.visibleName')}
            </Text>
            <Text variant="footnote" color={storyColors.secondaryLabel}>
              {t('post.originalTake')}
            </Text>
          </View>
          <ShelfDismissButton accessibilityLabel={t('post.dismissOriginal')} onPress={onDismissTitle} />
        </View>
      ) : null}
      <View style={[styles.video, { flexBasis: room, minHeight: room }]} testID="post-video">
        {video}
      </View>
      <TrimTools
        clipMs={clipMs}
        editor={editor}
        playback={playback}
        touch={touch}
        stills={stills}
        sound={<SoundButton editor={editor} />}
      >
        {onCrop ? <EditPill icon="crop" words={t('crop.title')} onPress={onCrop} /> : null}
      </TrimTools>
      <InsetGroupedList separatorInset="gutter">
        <LogAndBoardRow {...place} disabled={isPosting} />
        {newLog ? <NewLogStatus {...newLog} /> : null}
        {newLog && newLog.form.status !== 'flash' ? <NewLogTries {...newLog} /> : null}
      </InsetGroupedList>
      {notes}
      {step ? (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow label={t('yours.leaveOut')} disabled={isPosting} onPress={step.onLeaveOut} />
        </InsetGroupedList>
      ) : null}
    </PostPage>
  );
}

const VIDEO_HEIGHT = 240;

const styles = StyleSheet.create({
  // Takes the room the rest leaves, and scrolls away with it when that is too little to see anything.
  video: { flexGrow: 1, flexShrink: 0 },
  problem: { paddingHorizontal: spacing[4] },
  reminder: {
    ...cardCorners,
    backgroundColor: storyColors.card,
    padding: spacing[3],
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  words: { flex: 1, gap: spacing[1] },
});
