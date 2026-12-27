import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { borrowed } from '../../lib/video-compare/borrowed';
import { keepPair } from '../../lib/video-compare/keep-pair';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import type { Run } from '../attempts/use-one-at-a-time';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { EmptyState } from '../EmptyState';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { openCompare } from '../video-compare/open-compare';
import { useCompareHosted } from '../video-compare/use-compare-hosted';

type Options = { archive: Archive; run: Run; begin: () => AbortController; done: () => void };
type CompareSelected = {
  tries: (first: Attempt, second: Attempt) => void;
  beta: (attempt: Attempt) => void;
  /** Null while no video of somebody else is on its way. */
  getting: { stop: () => void } | null;
  sheet: ReactNode;
};

const comparedClimb = ({ boardName, climbUuid, climbName, angle }: Attempt) => ({
  boardName,
  uuid: climbUuid,
  name: climbName,
  angle,
  difficulty: null,
});

/** Two of their own videos side by side, or one of them beside a video that somebody posted. Both stay private. */
export function useCompareSelected({ archive, run, begin, done }: Options): CompareSelected {
  const { t } = useTranslation('video');
  const tries = (first: Attempt, second: Attempt) =>
    void run(async () => {
      const { signal } = begin();
      const kept = await keepPair({
        owner: archive.owner,
        climb: comparedClimb(first),
        other: { kind: 'try' },
        picked: [borrowed(first), borrowed(second)],
        stillWanted: () => archive.current() && !signal.aborted,
      });
      if (kept && archive.current() && !signal.aborted) {
        done();
        openCompare(kept.comparison.id, kept.comparison.moves.length === 0);
      }
    }, t('offer.failed'));

  const onReady = useCallback(
    (id: string, isLineUp: boolean) => {
      done();
      openCompare(id, isLineUp);
    },
    [done],
  );
  const { start, isGetting, cancel } = useCompareHosted(archive.owner, useAuthGeneration(), 'logbook', onReady);
  const { data: attempt, visible, open, close, clearIfClosed } = useDeferredSheetData<Attempt>();
  const chosen = useRef<ShownVideo>(undefined);
  const onDismissed = () => {
    const video = chosen.current;
    chosen.current = undefined;
    if (attempt && video?.seconds && video.size) {
      const { id, climber, seconds, size } = video;
      start({
        id,
        climb: comparedClimb(attempt),
        seconds,
        ...size,
        other: { kind: 'climber', name: climber?.displayName ?? null, reel: null, video: id },
        borrowed: borrowed(attempt),
      });
    }
    clearIfClosed();
  };
  const beta = (clip: Attempt) => {
    chosen.current = undefined;
    open(clip);
  };
  return {
    tries,
    beta,
    getting: isGetting ? { stop: cancel } : null,
    sheet: attempt ? (
      <BetaToCompare
        attempt={attempt}
        visible={visible}
        onChoose={(video) => {
          // Whatever comes next opens a dialog or a screen, which has to wait until this sheet is gone.
          chosen.current = video;
          close();
        }}
        onClose={close}
        onFullyDismissed={onDismissed}
      />
    ) : null,
  };
}

const idOf = ({ id }: ShownVideo) => id;

type BetaToCompareProps = {
  attempt: Attempt;
  visible: boolean;
  onChoose: (video: ShownVideo) => void;
  onClose: () => void;
  onFullyDismissed: () => void;
};

/** Which of the posted videos goes beside theirs. Only the climb is asked about, never the private video. */
function BetaToCompare({ attempt, visible, onChoose, onClose, onFullyDismissed }: BetaToCompareProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { rows, isWaiting, isError, refetch } = useHostedOnClimb(attempt.boardName, attempt.climbUuid, true);
  const [page] = useState(() => ({ page: 'climb', angle: attempt.angle }) as const);
  const choices = rows
    .map(shownRow)
    .filter(({ isMine, stage, seconds, size }) => !isMine && stage.kind === 'live' && !!seconds && !!size);
  const nothing = () => {
    if (isError) {
      return <Button title={common('actions.retry')} variant="tonal" onPress={() => void refetch()} />;
    }
    return isWaiting ? (
      <ActivityIndicator accessibilityLabel={common('actions.loading')} />
    ) : (
      <EmptyState size="section" title={t('archiveCompare.empty')} />
    );
  };
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      scrollable
      header={<SheetTopBar title={t('archiveCompare.beta')} leading={{ kind: 'close', onPress: onClose }} />}
    >
      {choices.length > 0 ? (
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.choices}
          data={choices}
          keyExtractor={idOf}
          initialNumToRender={4}
          renderItem={({ item }) => (
            <HostedVideoCard video={item} on={page} onOpen={onChoose} accessibilityHint={t('archiveCompare.beta')} />
          )}
        />
      ) : (
        nothing()
      )}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  choices: { gap: spacing[3], padding: spacing[4] },
});
