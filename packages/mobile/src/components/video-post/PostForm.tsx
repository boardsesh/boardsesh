import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { trimLength } from '@boardsesh/video-edit';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { isLongEnoughForReels } from '../../lib/video-post/reel-plan';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import type { Audience } from './audience';
import { EditPanel, type EditPlayback } from './EditPanel';
import { PostPage } from './PostPage';
import type { VideoEditor } from './use-video-edit';
import type { VideoPostTarget } from './video-post-target';

export type PostFormProps = {
  target: VideoPostTarget;
  audience: Audience;
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  /** The video itself, and its stills for the strip. */
  video: ReactNode;
  stills: (width: number) => ReactNode;
  /** The video is being copied into the app. A moment, and nothing can be changed meanwhile. */
  isPosting: boolean;
  problem: string | null;
  onCancel: () => void;
  onPost: () => void;
};

/** The one screen between picking a video and posting it. */
export function PostForm({
  target,
  audience,
  clipMs,
  editor,
  playback,
  video,
  stills,
  isPosting,
  problem,
  onCancel,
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
  const line = climbLine({ ...climb, difficulty }, formatGrade, t);
  return (
    <PostPage
      bar={{
        title: name,
        subtitle: [line, who.inBar].filter(Boolean).join(' · ') || undefined,
        leading: { kind: 'cancel', onPress: onCancel, disabled: isPosting },
        trailing: { kind: 'send', label: t('post.post'), prominent: true, loading: isPosting, onPress: onPost },
      }}
      isHeld={isPosting}
    >
      <InlineSheetError message={problem} visible scope="post" />
      <View style={styles.video}>{video}</View>
      <EditPanel clipMs={clipMs} editor={editor} playback={playback} stills={stills} />
      <InsetGroupedList>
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
      <Text variant="footnote" color={storyColors.secondaryLabel} style={styles.note}>
        {isLongEnoughForReels(trimLength(editor.edit)) ? t('post.next') : t('sent.tooShort')}
      </Text>
    </PostPage>
  );
}

const styles = StyleSheet.create({
  // Takes the room the rest leaves, and scrolls away with it when that is too little to see anything.
  video: { flexGrow: 1, flexShrink: 0, flexBasis: 240 },
  note: { paddingHorizontal: spacing[1] },
});
