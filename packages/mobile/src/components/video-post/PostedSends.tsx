import { memo, useEffect } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { shownPost } from '../../lib/climb-videos/shown-video';
import { videoPlace } from '../../lib/climb-videos/video-place';
import { isSameFile, type QueuedSend } from '../../lib/video-post/send-batch';
import { AttemptStill } from '../attempts/AttemptStill';
import { useClimbName } from '../attempts/use-climb-name';
import { useVideoWords } from '../climb-videos/use-video-words';
import { openVideo } from '../video-player/open-video';
import { PostedSendsView, SendRow } from './PostedSendsView';
import { useFollowedPost } from './use-followed-post';
import type { SendsToPost } from './use-sends-to-post';
import { useShortAudience } from './use-short-audience';

type PostedSendsProps = {
  archive: Archive;
  sends: Pick<
    SendsToPost,
    'stage' | 'receipts' | 'approved' | 'readyCount' | 'problemOf' | 'whoOf' | 'failed' | 'stop'
  >;
  clips: readonly Attempt[];
  /** A skipped video can stay in the report after it loses its posting page. */
  pageIds: ReadonlySet<string>;
  /** Still theirs to post, and waiting for a yes on their pages. */
  unanswered: readonly string[];
  /** Leaving throws away a trim, a crop or a log that they changed. A yes alone is no change. */
  hasChanges: boolean;
  /** To the page of one that is still here. */
  onOpenPage: (id: string) => void;
  onPost: () => void;
  onClose: () => void;
};

/**
 * Several sends as a list: under the question about all of them when none needed a look, and after Post, where each
 * of them is. The videos go on without this screen.
 */
export function PostedSends({
  archive,
  sends,
  clips,
  pageIds,
  unanswered,
  hasChanges,
  onOpenPage,
  onPost,
  onClose,
}: PostedSendsProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const audiences = useShortAudience();
  const { stage, receipts, approved, readyCount, problemOf, whoOf, failed, stop } = sends;
  const isPosting = stage === 'posting';
  const remaining = approved.filter(({ attempt }) => pageIds.has(attempt.id)).length + unanswered.length;
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: hasChanges,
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
    const send = agreed.get(clip.id);
    if (!problem && !send && !unanswered.includes(clip.id)) {
      return [];
    }
    const who = whoOf(clip.id);
    return (
      <SendRow
        key={clip.id}
        still={<AttemptStill archive={archive} attempt={clip} isPlain style={styles.still} />}
        name={nameOf(clip.climbName)}
        about={[who && audiences[who], send?.board && videoPlace(send.board, clip.boardName, t)]
          .filter(Boolean)
          .join(' · ')}
        line={problem ?? t('sendBatch.waiting')}
        isWrong={problem !== null}
        onPress={isPosting || !pageIds.has(clip.id) ? null : () => onOpenPage(clip.id)}
      />
    );
  });
  return (
    <PostedSendsView
      stage={stage}
      remaining={remaining}
      number={readyCount + unanswered.length}
      failed={failed}
      onStop={stop}
      onClose={() => void requestClose()}
      onPost={onPost}
    >
      {rows}
    </PostedSendsView>
  );
}

type QueuedRowProps = { archive: Archive; clip: Attempt; receipt: QueuedSend; isHeld: boolean };

/** One that is in the queue. Its own page has the rest, Instagram included. */
const QueuedRow = memo(function QueuedRow({ archive, clip, receipt, isHeld }: QueuedRowProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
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
      // The picture is of the video in their photos, which can be another one by now.
      still={
        isSameFile(attempt, clip) ? (
          <AttemptStill archive={archive} attempt={clip} isPlain style={styles.still} />
        ) : null
      }
      name={nameOf(attempt.climbName)}
      about=""
      line={line()}
      isWrong={video?.stage.kind === 'failed'}
      // Another screen on top of this one stops the ones that are not in the queue yet.
      onPress={video && !isHeld ? () => openVideo({ video, justPosted: { original: null } }) : null}
    />
  );
});

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
