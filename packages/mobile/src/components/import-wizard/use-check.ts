import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { buildQueue, nextQueue, sureVideos } from '../../lib/attempts/check-questions/queue';
import type { AnswerEvent, CheckCard } from '../../lib/attempts/check-questions/types';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { additionOf, type AnswerStep } from '../../lib/attempts/import-wizard/answer-queue';
import {
  askAgain,
  cardsFor,
  doubleTapMs,
  isGoneCard,
  leftToFile,
  patchFor,
  skipVideo,
  videosIn,
} from '../../lib/attempts/import-wizard/check-pass';
import { answersFor } from '../../lib/attempts/import-wizard/run-answers';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import { acceptedReadings } from '../../lib/attempts/review-groups';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { useCheckContext } from './use-check-context';
import { useWaitingClips } from './use-waiting-clips';

type Options = {
  archive: Archive;
  run: ImportRun | null;
  /** Only the videos of the run. Otherwise, and once the run is no longer known, everything that waits. */
  isAboutRun: boolean;
  hidden?: ReadonlySet<string>;
  session?: ReviewSession;
};
/** Over the question: the climbs to choose from, or the video on its way into parts. */
export type CheckDetour = {
  is: 'climbs' | 'split';
  answerId: string;
  /** What it was opened for. Another card can be in front by the time that they come back. */
  card: CheckCard;
};

/** The questions of a visit, one after the other. `check-questions/` has all of the rules. */
export function useCheck({ archive, run, isAboutRun, hidden, session }: Options) {
  const { t } = useTranslation('video');
  const { clips: waiting, latest, show, hold } = useWaitingClips(archive);
  const { context, isReading } = useCheckContext(archive, run, waiting ?? latest.current, session);
  const runId = run?.id ?? null;
  const answers = useMemo(() => answersFor(archive, runId), [archive, runId]);
  const pass = useSyncExternalStore(answers.subscribe, answers.pass);
  const [detour, setDetour] = useState<CheckDetour | null>(null);
  const [answered, setAnswered] = useState(0);
  /** Answered or saved in this visit. */
  const [settled, setSettled] = useState<readonly string[]>([]);
  /** Cut out of a video of this visit. No run knows them, and they are asked about here too. */
  const [parts, setParts] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const movedOn = useRef(-Infinity);

  const isLoaded = waiting !== null && !isReading;
  const ofRun = useMemo(() => new Set(run ? idsToSort(run) : []), [run]);
  // One that was stopped files nothing any more, so what came in is up to this screen.
  const isStopped = run?.phase === 'stopped';
  const filedByRun = useMemo(() => (isStopped ? new Set<string>() : ofRun), [isStopped, ofRun]);
  const isRunKnown = runId !== null;
  const scope = useMemo(() => {
    if (isAboutRun && isRunKnown) {
      return new Set([...ofRun, ...parts]);
    }
    return hidden ? new Set(latest.current.map(({ id }) => id).filter((id) => !hidden.has(id))) : null;
    // `waiting` changes with `latest`.
  }, [isAboutRun, isRunKnown, ofRun, parts, hidden, latest, waiting]);
  const queue = useMemo(() => buildQueue(waiting ?? [], context, pass), [waiting, context, pass]);
  const cards = useMemo(() => cardsFor(queue, waiting ?? [], scope), [queue, waiting, scope]);
  const card = isLoaded ? cards[0] : undefined;
  /** Waited since an earlier import, and their log settles them. No run files them, so that takes a tap. */
  const ready = useMemo(
    () => queue.sure.filter((id) => !filedByRun.has(id) && (scope === null || scope.has(id))),
    [queue, filedByRun, scope],
  );

  const skipped = useMemo(() => queue.skipped.filter((id) => scope === null || scope.has(id)), [queue, scope]);

  const moveOn = () => {
    movedOn.current = performance.now();
    setAnswered((count) => count + 1);
    setDetour(null);
    setError(null);
    hapticSelection();
  };
  const isDoubleTap = () => performance.now() - movedOn.current < doubleTapMs;

  /**
   * On screen at once, and written behind it. One that fails takes back what `undo` says, and so do the answers about
   * the same videos that were built on it. The videos of `was` are again as they were before the one that failed.
   */
  const write = (step: AnswerStep, undo?: () => void, was: readonly ReviewClip[] = []) => {
    const release = hold();
    void answers.give(step).then((outcome) => {
      if (outcome !== 'landed' && archive.current()) {
        undo?.();
        if (outcome === 'failed' && was.length) {
          const before = new Map(was.map((clip) => [clip.id, clip]));
          show(latest.current.map((clip) => before.get(clip.id) ?? clip));
        }
        setError(t('attempts.changeFailed'));
      }
      return release();
    });
  };
  const comesBack = (ids: readonly string[]) => () => {
    setAnswered((count) => Math.max(0, count - 1));
    setSettled((all) => all.filter((id) => !ids.includes(id)));
  };

  const give = (about: CheckCard, event: AnswerEvent) => {
    if (isDoubleTap()) {
      return;
    }
    const before = answers.pass();
    const answeredCards = new Map(before.answeredCards);
    if (detour || buildQueue(latest.current, context, before).cards.some(({ id }) => id === about.id)) {
      // It is open, also when it was answered before: Undo put its video back in line.
      answeredCards.delete(about.id);
    }
    const from = { ...before, answeredCards };
    const { queue: after, videos, writes } = nextQueue({ cards: [about] }, event, latest.current, context, from);
    if (!writes.size) {
      return;
    }
    if ([...writes.values()].some(({ kind }) => kind === 'pick-climb')) {
      setDetour({ is: 'climbs', card: about, answerId: 'answerId' in event ? event.answerId : '' });
      return;
    }
    const known = sureVideos(latest.current, context, before).map(({ clip }) => clip.id);
    moveOn();
    if (!('skip' in event)) {
      setSettled((ids) => [...ids, ...about.videoIds]);
    }
    const patches = [...writes].flatMap(([id, one]) => {
      const patch = patchFor(one);
      return patch ? [{ id, patch }] : [];
    });
    const was = latest.current.filter(({ id }) => writes.has(id));
    show(videos);
    const change = additionOf(before, after.pass);
    const patchAll = async () => {
      for (const { id, patch } of patches) {
        await archive.updateReview([id], patch);
      }
    };
    const step = { about: about.videoIds, change, ...(patches.length > 0 && { write: patchAll }) };
    write(step, comesBack(about.videoIds), was);
    const mine = new Set(leftToFile(known, after.sure, filedByRun));
    if (mine.size) {
      write({
        write: async (landed) => {
          // From the library: an answer that this one built on can have failed.
          const sure = sureVideos(await archive.reviewClips(), context, landed).filter(({ clip }) => mine.has(clip.id));
          if (sure.length) {
            const ids = sure.map(({ clip }) => clip.id);
            await archive.finishReview(ids, acceptedReadings(sure));
          }
        },
      });
    }
  };

  return {
    isLoaded,
    card,
    detour,
    error,
    context,
    /** What waits, for the pictures and the climb picker. */
    waiting: waiting ?? latest.current,
    /** Null while it is not known. */
    cardCount: isLoaded ? cards.length : null,
    needLook: videosIn(cards),
    /** What is still without an answer, the skipped ones too: what `again` asks about. */
    leftToCheck: isLoaded ? new Set([...cards.flatMap(({ videoIds }) => videoIds), ...skipped]).size : 0,
    position: { index: answered + 1, total: answered + cards.length },
    /** Answered or saved in this visit. Those that wait no longer are in Your videos. */
    settled,
    answer: (answerId: string) => {
      if (!card || isGoneCard(card)) {
        return;
      }
      if (answerId === 'split' && !isDoubleTap()) {
        setDetour({ is: 'split', card, answerId });
        return;
      }
      give(card, { cardId: card.id, answerId });
    },
    pickClimb: (picked: AttemptProject) => {
      if (detour) {
        give(detour.card, { cardId: detour.card.id, answerId: detour.answerId, picked });
        setDetour(null);
      }
    },
    partAdded: (id: string) => setParts((ids) => [...ids, id]),
    /** At least one part is in, so the question about the whole video is answered. */
    splitDone: () => {
      if (detour) {
        // The parts can have taken the question along with them. Then there is nothing left to answer.
        give(detour.card, { cardId: detour.card.id, answerId: detour.answerId });
        setDetour(null);
      }
    },
    leaveDetour: useCallback(() => setDetour(null), []),
    skip: () => {
      if (!card || isDoubleTap()) {
        return;
      }
      if (isGoneCard(card)) {
        const [id] = card.videoIds;
        moveOn();
        write({ about: [id], change: (now) => skipVideo(now, id) });
        return;
      }
      give(card, { cardId: card.id, skip: true });
    },
    /** Only for a video whose file is gone: there is nothing left of it but its row. */
    remove: () => {
      if (!card || !isGoneCard(card) || isDoubleTap()) {
        return;
      }
      const [id] = card.videoIds;
      moveOn();
      show(latest.current.filter((clip) => clip.id !== id));
      write({ write: () => archive.discardReview(id) }, comesBack([id]));
    },
    readyCount: isLoaded ? ready.length : 0,
    saveReady: () => {
      if (!ready.length || isDoubleTap()) {
        return;
      }
      movedOn.current = performance.now();
      const mine = new Set(ready);
      const sure = sureVideos(latest.current, context, answers.pass()).filter(({ clip }) => mine.has(clip.id));
      setSettled((ids) => [...ids, ...ready]);
      show(latest.current.filter(({ id }) => !mine.has(id)));
      write({
        write: async () => {
          await archive.finishReview(ready, acceptedReadings(sure));
        },
      });
    },
    again: () => {
      write({ change: askAgain });
      setAnswered(0);
    },
  };
}
export type Check = ReturnType<typeof useCheck>;
