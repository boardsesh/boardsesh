import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TrimHandle } from '@boardsesh/video-edit';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import type { SheetTopBarLeading, SheetTopBarTrailing } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { EditPlayback } from './edit-playback';
import { EditPill } from './EditPill';
import { LogAndBoardRow, type LogAndBoardRowProps } from './LogAndBoardRow';
import { MakingSmaller } from './MakingSmaller';
import { NewLogStatus, NewLogTries, type NewLogFormProps } from './NewLogForm';
import { PostPage } from './PostPage';
import { SoundButton, TrimTools } from './TrimTools';
import type { MakingCopy } from './use-smaller-copy';
import { useTrimTouch } from './use-trim-touch';
import { useStepWords, type PostStepOf } from './use-step-words';
import type { VideoEditor } from './use-video-edit';

export type PostSendViewProps = {
  climbName: string;
  /** Grade and angle. Behind the step, so it is the name that gets cut. */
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
  /** The video is on its way into the queue, and nothing can be changed meanwhile. */
  isPosting?: boolean;
  /** The cropped or smaller copy of it, which takes longer than a moment. */
  making?: Pick<MakingCopy, 'percent' | 'isCropping'> | null;
  problem?: string | null;
  /** Why it needs a look before it goes up. Gives way to a problem. */
  look?: string | null;
  /** What to know about this video, under everything else. */
  notes?: ReactNode;
  /** Null when there is nothing to crop: an upright video without the pixels for a zoom. */
  onCrop: (() => void) | null;
  /** The handle whose small steps are there from the start. */
  opensOn?: TrimHandle;
  /** Back for the second of several. While a copy is being made it stops that. */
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
  making = null,
  problem = null,
  look = null,
  notes,
  onCrop,
  opensOn,
  leading,
  onward,
}: PostSendViewProps) {
  const { t } = useTranslation('video');
  const touch = useTrimTouch(playback.isPlaying, opensOn);
  const stepWords = useStepWords(step);
  return (
    <PostPage
      bar={{
        title: climbName,
        subtitle: [stepWords, climbLine].filter(Boolean).join(' · ') || undefined,
        leading,
        trailing: { prominent: true, loading: isPosting, ...onward },
      }}
      status={
        making ? (
          <MakingSmaller {...making} />
        ) : (
          <ReadableColumn>
            <View style={styles.problem}>
              <InlineSheetError message={problem} visible scope="post" />
              {look && !problem ? (
                <Text variant="footnote" color={storyColors.secondaryLabel}>
                  {look}
                </Text>
              ) : null}
            </View>
          </ReadableColumn>
        )
      }
      isHeld={isPosting}
    >
      <View style={styles.video}>{video}</View>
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

const styles = StyleSheet.create({
  // Takes the room the rest leaves, and scrolls away with it when that is too little to see anything.
  video: { flexGrow: 1, flexShrink: 0, flexBasis: 240, minHeight: 240 },
  problem: { paddingHorizontal: spacing[4] },
});
