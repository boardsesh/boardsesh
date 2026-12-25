import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { reelObstacle, type ReelPlan, type ReelState } from '../../lib/video-post/reel-plan';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import type { Audience } from './audience';
import { BoardRow, type BoardRowProps } from './BoardRow';
import { EditPanel, type EditPlayback } from './EditPanel';
import { MakingSmaller } from './MakingSmaller';
import { PostPage } from './PostPage';
import type { MakingCopy } from './use-smaller-copy';
import type { VideoEditor } from './use-video-edit';
import type { VideoPostTarget } from './video-post-target';

export type PostFormProps = {
  target: VideoPostTarget;
  audience: Audience;
  /** Null when there is no board to name. */
  board: Omit<BoardRowProps, 'disabled'> | null;
  clipMs: number;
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
  onPost: () => void;
};

/** The one screen between picking a video and posting it. */
export function PostForm({
  target,
  audience,
  board,
  clipMs,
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
  onPost,
}: PostFormProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { formatGrade } = useGradeFormat();
  const { climb, difficulty } = target;
  const { name } = climb;
  const who = {
    everyone: { inBar: t('post.everyone'), inRow: t('post.everyoneOn', { climb: name }) },
    followers: { inBar: t('post.followers'), inRow: t('post.followersOn', { climb: name }) },
    wall: { inBar: null, inRow: t('post.wall') },
    owner: { inBar: null, inRow: t('post.owner', { climb: name }) },
    unknown: { inBar: null, inRow: t('post.climbers', { climb: name }) },
  }[audience];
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
  const line = climbLine({ ...climb, difficulty }, formatGrade, t);
  return (
    <PostPage
      bar={{
        title: name,
        subtitle: [line, who.inBar].filter(Boolean).join(' · ') || undefined,
        leading: { kind: 'cancel', onPress: onCancel, disabled: isPosting && !making?.canStop },
        trailing: { kind: 'send', label: t('post.post'), prominent: true, loading: isPosting, onPress: onPost },
      }}
      status={making ? <MakingSmaller percent={making.percent} /> : <WhyNotPosted problem={problem} />}
      isHeld={isPosting}
    >
      <View style={styles.video}>{video}</View>
      <EditPanel clipMs={clipMs} editor={editor} playback={playback} stills={stills} onEdit={onEdit} />
      <InsetGroupedList>
        {board ? <BoardRow {...board} disabled={isPosting} /> : null}
        <View style={insetGroupedRowStyles.row} accessible testID="post-audience">
          <View style={insetGroupedRowStyles.leading}>
            <Icon name="people" size={22} color={systemColors.secondaryLabel} />
          </View>
          <View style={insetGroupedRowStyles.text}>
            <Text variant="body">{who.inRow}</Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {t('post.people')}
            </Text>
          </View>
        </View>
      </InsetGroupedList>
      {next ? (
        <Text variant="footnote" color={storyColors.secondaryLabel} style={styles.note}>
          {next}
        </Text>
      ) : null}
    </PostPage>
  );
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
