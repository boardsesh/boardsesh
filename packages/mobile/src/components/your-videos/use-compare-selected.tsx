import { useCallback, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { borrowed } from '../../lib/video-compare/borrowed';
import { keepPair } from '../../lib/video-compare/keep-pair';
import type { Run } from '../attempts/use-one-at-a-time';
import { openCompare } from '../video-compare/open-compare';
import { useCompareHosted } from '../video-compare/use-compare-hosted';
import { CompareWithSheet, type CompareChoice, type CompareWith } from './CompareWithSheet';

type Options = { archive: Archive; run: Run; begin: () => AbortController; done: () => void };
type CompareSelected = {
  tries: (first: Attempt, second: Attempt) => void;
  beta: (attempt: Attempt) => void;
  /** Asks which video goes beside it: another one of theirs, or beta for whoever can watch that. */
  other: (attempt: Attempt, hasBeta: boolean) => void;
  /** Null while no video of somebody else is on its way. */
  getting: { stop: () => void } | null;
  /** The choice is up, or on its way out. */
  isAsking: boolean;
  sheet: ReactNode;
};

const comparedClimb = ({ boardName, climbUuid, climbName, angle }: Attempt) => ({
  boardName,
  uuid: climbUuid,
  name: climbName,
  angle,
  difficulty: null,
});

/** Two of their own videos side by side, or one of them beside a video that somebody posted. Neither is uploaded. */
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
  const withBeta = (attempt: Attempt, { id, climber, seconds, size }: ShownVideo) => {
    if (seconds && size) {
      start({
        id,
        climb: comparedClimb(attempt),
        seconds,
        ...size,
        other: { kind: 'climber', name: climber?.displayName ?? null, reel: null, video: id },
        borrowed: borrowed(attempt),
      });
    }
  };

  const { data: asked, visible, open, close, clearIfClosed } = useDeferredSheetData<CompareWith>();
  const chosen = useRef<CompareChoice>(undefined);
  const onDismissed = () => {
    const choice = chosen.current;
    chosen.current = undefined;
    if (asked && choice) {
      if ('video' in choice) {
        withBeta(asked.attempt, choice.video);
      } else {
        tries(asked.attempt, choice.attempt);
      }
    }
    clearIfClosed();
  };
  const ask = (wanted: CompareWith) => {
    chosen.current = undefined;
    open(wanted);
  };
  return {
    tries,
    beta: (attempt) => ask({ attempt, hasTries: false, hasBeta: true }),
    other: (attempt, hasBeta) => ask({ attempt, hasTries: true, hasBeta }),
    getting: isGetting ? { stop: cancel } : null,
    isAsking: asked !== null,
    sheet: asked ? (
      <CompareWithSheet
        archive={archive}
        asked={asked}
        visible={visible}
        onChoose={(choice) => {
          // Whatever comes next opens a dialog or a screen, which has to wait until this sheet is gone.
          chosen.current = choice;
          close();
        }}
        onClose={close}
        onFullyDismissed={onDismissed}
      />
    ) : null,
  };
}
