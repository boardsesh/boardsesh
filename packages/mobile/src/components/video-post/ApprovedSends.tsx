import { useEffect } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { videoPlace } from '../../lib/climb-videos/video-place';
import { AttemptStill } from '../attempts/AttemptStill';
import { useClimbName } from '../attempts/use-climb-name';
import { ApprovedSendsView, SendRow } from './ApprovedSendsView';
import type { SendsToPost } from './use-sends-to-post';
import { useShortAudience } from './use-short-audience';

type ApprovedSendsProps = {
  archive: Archive;
  sends: Pick<SendsToPost, 'isAsking' | 'approved' | 'readyCount' | 'problemOf' | 'whoOf'>;
  clips: readonly Attempt[];
  /** One that has a problem stays in the list after it loses its page. */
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

/** Several sends as a list: what is under the question about all of them, and the way to change one after a no. */
export function ApprovedSends({
  archive,
  sends,
  clips,
  pageIds,
  unanswered,
  hasChanges,
  onOpenPage,
  onPost,
  onClose,
}: ApprovedSendsProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const audiences = useShortAudience();
  const { isAsking, approved, readyCount, problemOf, whoOf } = sends;
  const remaining = approved.filter(({ attempt }) => pageIds.has(attempt.id)).length + unanswered.length;
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: hasChanges,
    busy: isAsking,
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

  const agreed = new Map(approved.map((send) => [send.attempt.id, send]));
  const rows = clips.flatMap((clip) => {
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
        onPress={!pageIds.has(clip.id) ? null : () => onOpenPage(clip.id)}
      />
    );
  });
  return (
    <ApprovedSendsView
      isAsking={isAsking}
      remaining={remaining}
      number={readyCount + unanswered.length}
      onClose={() => void requestClose()}
      onPost={onPost}
    >
      {rows}
    </ApprovedSendsView>
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
