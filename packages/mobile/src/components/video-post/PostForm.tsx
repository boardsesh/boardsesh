import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, type VideoTrim } from '@boardsesh/video-edit';
import { reelObstacle, type ReelPlan, type ReelState } from '../../lib/video-post/reel-plan';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { ReadableColumn } from '../ReadableColumn';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { Audience } from './audience';
import { AudienceChoice } from './AudienceChoice';
import { BoardRow, type BoardRowProps } from './BoardRow';
import { EditPanel, type EditPlayback } from './EditPanel';
import { LogRow, NewLogStatus, NewLogTries } from './LogRow';
import { MakingSmaller } from './MakingSmaller';
import { AudienceRow, usePostHeading } from './PostAudience';
import { PostPage } from './PostPage';
import type { LogToPost } from './use-log-to-post';
import type { MakingCopy } from './use-smaller-copy';
import { useSpokenTime } from './use-spoken-time';
import type { VideoEditor } from './use-video-edit';
import type { VideoPostTarget } from './video-post-target';

export type PostFormProps = {
  target: VideoPostTarget;
  audience: Audience;
  /** What it goes on, and what that means for who can watch. */
  log: Pick<LogToPost, 'audience' | 'picker' | 'row' | 'form' | 'isWaiting' | 'needsGrade' | 'pin'>;
  /** Null when there is no board to name. */
  board: Omit<BoardRowProps, 'disabled'> | null;
  clipMs: number;
  savedTrim?: VideoTrim;
  editor: VideoEditor;
  playback: EditPlayback;
  /** What the next step will say about Reels, so this one promises nothing else. */
  reel: {
    state: ReelState;
    plan: ReelPlan;
    /** Something from the editor goes along to Instagram, and Boardsesh won't show it. */
    hasStickers: boolean;
  };
  /** The video itself, and its stills for the strip. */
  video: ReactNode;
  stills: (width: number) => ReactNode;
  /** The video is being copied into the app, and nothing can be changed meanwhile. */
  isPosting: boolean;
  /** The smaller copy of a large video, which takes longer than a moment. */
  making: MakingCopy | null;
  problem: string | null;
  /** While a smaller copy is being made it stops that, and otherwise it leaves. */
  onCancel: () => void;
  /** Null when there is nothing more to change than what is here. */
  onEdit: (() => void) | null;
  /** Null when all of the video is posted, or when this build can't crop. */
  onCrop: (() => void) | null;
  /** The video is in the climber's own photos, where they can change it later. */
  isLinked?: boolean;
  selecting?: boolean;
  onPost: () => void;
};

/** The one screen between picking a video and posting it. */
export function PostForm({
  target,
  audience,
  log,
  board,
  clipMs,
  savedTrim,
  editor,
  playback,
  reel,
  video,
  stills,
  isPosting,
  making,
  problem,
  onCancel,
  onEdit,
  onCrop,
  isLinked,
  selecting,
  onPost,
}: PostFormProps) {
  const { t } = useTranslation('video');
  const heading = usePostHeading({ target, audience });
  const [isChoosing, setChoosing] = useState(false);
  const { picker } = log;
  // Their settings changed on another phone, so what they chose here has to be chosen again.
  const mustChoose = picker?.kind === 'new' && picker.privacy.revisionChanged;
  const isOpen = picker !== null && (isChoosing || mustChoose);
  // On a climb that isn't public yet nobody else watches, whatever the log says.
  const canChoose = picker !== null && (mustChoose || audience !== 'owner');
  const choose = () => {
    log.pin();
    setChoosing(!isChoosing);
  };
  const isNarrowLog = log.audience === 'only_me' || log.audience === 'followers';
  const obstacle = reelObstacle(reel.state, reel.plan);
  const onward = reel.hasStickers ? t('post.nextDrawn') : t('post.next');
  const next =
    obstacle === null
      ? onward
      : {
          checking: null,
          // Not worth a word to someone without Instagram, unless they made something for it.
          'no-instagram': reel.hasStickers ? t('post.drawnNowhere') : null,
          'old-app': t('sent.oldApp'),
          'too-short': reel.hasStickers ? t('editor.tooShort') : t('sent.tooShort'),
          'too-long': t('post.tooLong'),
          'too-long-with-board': t('post.tooLongWithBoard'),
        }[obstacle];
  return (
    <PostPage
      bar={{
        ...heading,
        leading: { kind: 'cancel', onPress: onCancel, disabled: isPosting && !making?.canStop },
        trailing: {
          kind: 'send',
          label: selecting ? t('sendBatch.add') : t('post.post'),
          prominent: true,
          loading: isPosting,
          disabled: log.isWaiting || log.needsGrade || mustChoose,
          onPress: onPost,
        },
      }}
      status={
        making ? (
          <MakingSmaller {...making} />
        ) : (
          <WhyNotPosted problem={log.needsGrade ? t('log.needsGrade') : problem} />
        )
      }
      isHeld={isPosting}
    >
      <View style={styles.video}>{video}</View>
      <EditPanel clipMs={clipMs} editor={editor} playback={playback} stills={stills} onCrop={onCrop} onEdit={onEdit} />
      {savedTrim ? <SavedTrimNote saved={savedTrim} posting={editor.edit.trim} /> : null}
      <AudienceRow
        target={target}
        audience={audience}
        isLikeLog={isNarrowLog && audience !== 'owner'}
        isOpen={isOpen}
        disabled={isPosting}
        onPress={canChoose ? choose : null}
      >
        <LogRow {...log.row} disabled={isPosting} />
        {log.form ? <NewLogStatus {...log.form} /> : null}
        {log.form && log.form.form.status !== 'flash' ? <NewLogTries {...log.form} /> : null}
        {board ? <BoardRow {...board} disabled={isPosting} /> : null}
      </AudienceRow>
      {isOpen && canChoose ? <AudienceChoice picker={picker} disabled={isPosting} /> : null}
      {next || selecting ? (
        <Text variant="footnote" color={storyColors.secondaryLabel} style={styles.note}>
          {selecting ? t('sendBatch.private') : next}
        </Text>
      ) : null}
      {isLinked && !selecting ? (
        <Text variant="footnote" color={storyColors.secondaryLabel} style={styles.note}>
          {t('post.copyNote')}
        </Text>
      ) : null}
    </PostPage>
  );
}

/** A private selection can be longer than a post. Moving either handle can slide both ends. */
function SavedTrimNote({ saved, posting }: { saved: VideoTrim; posting: VideoTrim }) {
  const { t } = useTranslation('video');
  const spoken = useSpokenTime();
  const start = posting.startMs - saved.startMs;
  const end = saved.endMs - posting.endMs;
  const note = () => {
    if (start < 0 || end < 0) {
      return t('post.outsideTrim');
    }
    if (saved.endMs - saved.startMs <= LONGEST_MS) {
      return null;
    }
    // Match the tenth-second precision of the handles. Never say “0 seconds” was skipped.
    if (start >= 50 && end >= 50) {
      return t('post.skipsBoth', { start: spoken(start), end: spoken(end) });
    }
    if (start >= 50) {
      return t('post.skipsStart', { time: spoken(start) });
    }
    return end >= 50 ? t('post.skipsEnd', { time: spoken(end) }) : null;
  };
  const words = note();
  return words ? (
    <Text variant="footnote" color={storyColors.label} style={styles.note}>
      {words}
    </Text>
  ) : null;
}

/** Where the percentage was, so it is in sight for whoever scrolled down to the trim. */
function WhyNotPosted({ problem }: { problem: string | null }) {
  return (
    <ReadableColumn>
      <View style={styles.problem}>
        <InlineSheetError message={problem} visible scope="post" />
      </View>
    </ReadableColumn>
  );
}

const styles = StyleSheet.create({
  // Takes the room the rest leaves, and scrolls away with it when that is too little to see anything.
  video: { flexGrow: 1, flexShrink: 0, flexBasis: 240 },
  note: { paddingHorizontal: spacing[1] },
  problem: { paddingHorizontal: spacing[4] },
});
