import { memo, useEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { shownPost } from '../../lib/climb-videos/shown-video';
import { isSameFile, type QueuedSend } from '../../lib/video-post/send-batch';
import { borderRadius, spacing } from '../../theme/tokens';
import { AttemptStill } from '../attempts/AttemptStill';
import { useVideoWords } from '../climb-videos/use-video-words';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { openVideo } from '../video-player/open-video';
import { PostPage } from './PostPage';
import { useFollowedPost } from './use-followed-post';
import type { SendsToPost } from './use-sends-to-post';
import { useShortAudience } from './use-short-audience';

type PostedSendsProps = {
  archive: Archive;
  sends: Pick<
    SendsToPost,
    'stage' | 'receipts' | 'approved' | 'readyCount' | 'problemOf' | 'whoOf' | 'failed' | 'post' | 'stop'
  >;
  clips: readonly Attempt[];
  /** A skipped video can stay in the report after it loses its posting page. */
  pageIds: ReadonlySet<string>;
  /** Back to the page of one that is still here. */
  onOpenPage: (id: string) => void;
  onClose: () => void;
};

/** After Post for several: where each of them is. The videos go on without this screen. */
export function PostedSends({ archive, sends, clips, pageIds, onOpenPage, onClose }: PostedSendsProps) {
  const { t } = useTranslation('video');
  const audiences = useShortAudience();
  const { stage, receipts, approved, readyCount, problemOf, whoOf, failed, post, stop } = sends;
  const isPosting = stage === 'posting';
  const remaining = approved.filter(({ attempt }) => pageIds.has(attempt.id)).length;
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: remaining > 0,
    busy: stage !== 'choosing',
    onClose,
  });
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      void requestClose();
      return true;
    });
    return () => back.remove();
  }, [isFocused, requestClose]);

  const queued = new Map(receipts.map((receipt) => [receipt.attempt.id, receipt]));
  const agreed = new Map(approved.map((send) => [send.attempt.id, send]));
  const rows = clips.flatMap((clip) => {
    const receipt = queued.get(clip.id);
    if (receipt) {
      return <QueuedRow key={clip.id} archive={archive} clip={clip} receipt={receipt} isHeld={isPosting} />;
    }
    const problem = problemOf(clip.id);
    if (!problem && !agreed.has(clip.id)) {
      return [];
    }
    const who = whoOf(clip.id);
    return (
      <SendRow
        key={clip.id}
        archive={archive}
        clip={clip}
        name={clip.climbName}
        about={who && audiences[who]}
        line={problem ?? t('sendBatch.waiting')}
        isWrong={problem !== null}
        onPress={isPosting || !pageIds.has(clip.id) ? null : () => onOpenPage(clip.id)}
      />
    );
  });
  return (
    <PostPage
      bar={{
        title: isPosting || remaining === 0 ? t('sent.title') : t('sendBatch.left', { count: remaining }),
        leading: isPosting
          ? { kind: 'cancel', label: t('sendBatch.stop'), onPress: stop }
          : { kind: 'close', onPress: () => void requestClose() },
        trailing:
          !isPosting && readyCount > 0
            ? {
                kind: 'send',
                prominent: true,
                label: readyCount > 1 ? t('yours.post', { number: readyCount }) : t('post.post'),
                loading: stage === 'asking',
                onPress: post,
              }
            : undefined,
      }}
      status={<InlineSheetError message={failed} visible scope="post" />}
    >
      <InsetGroupedList separatorInset="gutter">{rows}</InsetGroupedList>
      {isPosting ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('sendBatch.keepOpen')}
        </Text>
      ) : null}
    </PostPage>
  );
}

type SendRowProps = {
  archive: Archive;
  clip: Attempt;
  name: string;
  /** Who can watch. */
  about: string | null;
  line: string;
  isWrong: boolean;
  /** The picture is of the video in their photos, which can be another one by now. */
  hasStill?: boolean;
  onPress: (() => void) | null;
};

function SendRow({ archive, clip, name, about, line, isWrong, hasStill = true, onPress }: SendRowProps) {
  const content = (
    <>
      {hasStill ? <AttemptStill archive={archive} attempt={clip} isPlain style={styles.still} /> : null}
      <View style={styles.words}>
        <Text variant="headline" color={storyColors.label}>
          {name}
        </Text>
        {about ? (
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {about}
          </Text>
        ) : null}
        <Text variant="subheadline" color={isWrong ? storyColors.error : storyColors.secondaryLabel}>
          {line}
        </Text>
      </View>
    </>
  );
  return onPress ? (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[name, about, line].filter(Boolean).join(', ')}
      style={styles.row}
    >
      {content}
    </PressableSurface>
  ) : (
    <View style={styles.row} accessible>
      {content}
    </View>
  );
}

type QueuedRowProps = { archive: Archive; clip: Attempt; receipt: QueuedSend; isHeld: boolean };

/** One that is in the queue. Its own page has the rest, Instagram included. */
const QueuedRow = memo(function QueuedRow({ archive, clip, receipt, isHeld }: QueuedRowProps) {
  const { t } = useTranslation('video');
  const { attempt, on, postId, queueUri } = receipt;
  const { climb } = on.target;
  const { post } = useFollowedPost(postId, climb, queueUri);
  const video = post && shownPost(post);
  const words = useVideoWords();
  const line = () => {
    if (!video) {
      return t('sendBatch.noLongerQueued');
    }
    return words(video)?.line ?? t('sent.live');
  };
  return (
    <SendRow
      archive={archive}
      clip={clip}
      name={attempt.climbName}
      about={null}
      line={line()}
      isWrong={video?.stage.kind === 'failed'}
      hasStill={isSameFile(attempt, clip)}
      // Another screen on top of this one stops the ones that are not in the queue yet.
      onPress={video && !isHeld ? () => openVideo({ video, justPosted: { original: null } }) : null}
    />
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 84,
  },
  still: { width: 48, height: 68, borderRadius: borderRadius.md, overflow: 'hidden' },
  words: { flex: 1, minWidth: 0, gap: 2 },
});
