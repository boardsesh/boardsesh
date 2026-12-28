import { useCallback, useRef, useState, type ReactNode } from 'react';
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
import { pickBeside } from '../video-compare/pick-beside';
import { useCompareHosted } from '../video-compare/use-compare-hosted';
import { usePickTry } from '../video-compare/use-pick-try';
import { CompareWithSheet, type CompareChoice, type CompareWith } from './CompareWithSheet';

type Options = {
  archive: Archive;
  run: Run;
  begin: () => AbortController;
  done: () => void;
  /** They can watch what others posted. */
  canWatch: boolean;
};
type CompareSelected = {
  tries: (first: Attempt, second: Attempt) => void;
  /** Asks which video of another climber goes beside it: posted beta for whoever can watch that, or one they have. */
  beta: (attempt: Attempt) => void;
  /** The same, with their own other ones too. */
  other: (attempt: Attempt) => void;
  /** Null while no video of somebody else is on its way. */
  getting: { stop: () => void } | null;
  /** The phone's picker is up, or its video is still being copied. */
  isPicking: boolean;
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

/** Two of their own videos side by side, or one of them beside another climber's. Neither one is uploaded. */
export function useCompareSelected({ archive, run, begin, done, canWatch }: Options): CompareSelected {
  const { t } = useTranslation('video');
  const keep = (save: (stillWanted: () => boolean) => ReturnType<typeof keepPair>) =>
    run(async () => {
      const { signal } = begin();
      const stillWanted = () => archive.current() && !signal.aborted;
      const kept = await save(stillWanted);
      if (kept && stillWanted()) {
        done();
        openCompare(kept.comparison.id, kept.comparison.moves.length === 0);
      }
    }, t('offer.failed'));
  const tries = (first: Attempt, second: Attempt) =>
    void keep((stillWanted) =>
      keepPair({
        owner: archive.owner,
        climb: comparedClimb(first),
        other: { kind: 'try' },
        picked: [borrowed(first), borrowed(second)],
        stillWanted,
      }),
    );

  const pickTheirs = usePickTry();
  const [isPicking, setPicking] = useState(false);
  const withPicked = async (attempt: Attempt) => {
    setPicking(true);
    await keep((stillWanted) =>
      pickBeside({
        owner: archive.owner,
        climb: comparedClimb(attempt),
        mine: borrowed(attempt),
        pickTheirs,
        stillWanted,
      }),
    );
    setPicking(false);
  };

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
      if (choice === 'pick') {
        void withPicked(asked.attempt);
      } else if ('video' in choice) {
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
    beta: (attempt) => ask({ attempt, hasTries: false, hasBeta: canWatch }),
    other: (attempt) => ask({ attempt, hasTries: true, hasBeta: canWatch }),
    getting: isGetting ? { stop: cancel } : null,
    isPicking,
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
