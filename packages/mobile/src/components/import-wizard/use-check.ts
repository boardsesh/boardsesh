import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportUndone } from '@boardsesh/analytics';
import { buildQueue, nextQueue, sureVideos } from '../../lib/attempts/check-questions/queue';
import type { AnswerEvent, CheckCard, CheckPass, CheckText } from '../../lib/attempts/check-questions/types';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import {
  additionOf,
  takingAway,
  type AnswerQueue,
  type AnswerStep,
} from '../../lib/attempts/import-wizard/answer-queue';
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
import { acceptedHere } from '../../lib/attempts/import-wizard/accepted-here';
import { answersFor } from '../../lib/attempts/import-wizard/run-answers';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import { fileHere, takeBackAnswer, type FiledHere } from '../../lib/attempts/import-wizard/take-back';
import { acceptedReadings } from '../../lib/attempts/review-groups';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { trackVideoImport } from '../../lib/track-video-import';
import { useWaitingClips } from '../attempts/use-waiting-clips';
import { useCheckContext } from './use-check-context';
import { useLeftoverTurns } from './use-leftover-turns';
import { useRefusalWords } from './use-refusal-words';
import { useRunParts } from './use-run-parts';

type Options = {
  archive: Archive;
  run: ImportRun | null;
  /** Only the videos of the run. Otherwise, and once the run is no longer known, everything that waits. */
  isAboutRun: boolean;
  /** The questions are on screen. */
  isAsking: boolean;
  hidden?: ReadonlySet<string>;
  session?: ReviewSession;
};
/** Over the question: the climbs to choose from, or the video on its way into parts. */
export type CheckDetour = {
  is: 'climbs' | 'split';
  /** Null for a split that no question asked for. */
  answerId: string | null;
  /** What it was opened for. Another card can be in front by the time that they come back. */
  card: CheckCard;
  /** The one that is split. */
  clipId?: string;
};

/** What they said last, for the line that takes it back. */
export type SaidLast = { is: 'skip' } | { is: 'climb'; name: string } | { is: 'answer'; label: CheckText };
type LastAnswer = {
  of: AnswerQueue;
  said: SaidLast;
  about: readonly string[];
  /** Every video that it changed or settled, as it was before. */
  clips: readonly ReviewClip[];
  before: CheckPass;
  after: CheckPass;
  filed: FiledHere;
  /** The question is open again, by Undo or because the answer could not be written. Only the first one counts. */
  isBack: boolean;
};
/** What they did in this visit, for the numbers. */
export type CheckCounts = { answered: number; skipped: number; removed: number; takenBack: number; untrimmed: number };
const NOBODYS: ReadonlySet<string> = new Set();
const NO_COUNTS: CheckCounts = { answered: 0, skipped: 0, removed: 0, takenBack: 0, untrimmed: 0 };

function saidIn({ answers }: CheckCard, event: AnswerEvent): SaidLast {
  if ('skip' in event) {
    return { is: 'skip' };
  }
  const answer = answers.find(({ id }) => id === event.answerId);
  const climb = event.picked ?? answer?.climb;
  return climb ? { is: 'climb', name: climb.climbName } : { is: 'answer', label: answer?.label ?? { key: '' } };
}

/** The questions of a visit, one after the other. `check-questions/` has all of the rules. */
export function useCheck({ archive, run, isAboutRun, isAsking, hidden, session }: Options) {
  const { t } = useTranslation('video');
  const { clips: waiting, latest, show, hold } = useWaitingClips(archive);
  const [detour, setDetour] = useState<CheckDetour | null>(null);
  const [pickedVideo, setPickedVideo] = useState<string | null>(null);
  const ofRun = useMemo(() => new Set(run ? idsToSort(run) : []), [run]);
  // One that was stopped files nothing any more, so what came in is up to this screen.
  const isStopped = run?.phase === 'stopped';
  const filedByRun = useMemo(() => (isStopped ? new Set<string>() : ofRun), [isStopped, ofRun]);
  const leftover = useMemo(() => waiting && waiting.filter(({ id }) => !filedByRun.has(id)), [waiting, filedByRun]);
  // Not while they split one: that reads and cuts with the same parts of the phone. A read on its way stops then too.
  const turns = useLeftoverTurns(archive, leftover, isAsking && detour === null);
  const { context, isReading } = useCheckContext(archive, run, waiting ?? latest.current, session, turns);
  const runId = run?.id ?? null;
  const answers = useMemo(() => answersFor(archive, runId), [archive, runId]);
  const pass = useSyncExternalStore(answers.subscribe, answers.pass);
  const refusalWords = useRefusalWords();
  const [answered, setAnswered] = useState(0);
  /** Answered or saved in this visit. */
  const [settled, setSettled] = useState<readonly string[]>([]);
  /** Cut out of a video of this visit. The journal has these too, and the ones of an earlier visit. */
  const [newParts, setParts] = useState<readonly string[]>([]);
  // The run files none of them, so they are asked about here.
  const parts = useRunParts(archive, isAboutRun ? runId : null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<LastAnswer | null>(null);
  const counts = useRef({ ...NO_COUNTS });
  const movedOn = useRef(-Infinity);

  const isLoaded = waiting !== null && parts !== null && !isReading;
  const isRunKnown = runId !== null;
  const scope = useMemo(() => {
    if (isAboutRun && isRunKnown) {
      return new Set([...ofRun, ...(parts ?? []), ...newParts]);
    }
    return hidden ? new Set(latest.current.map(({ id }) => id).filter((id) => !hidden.has(id))) : null;
    // `waiting` changes with `latest`.
  }, [isAboutRun, isRunKnown, ofRun, parts, newParts, hidden, latest, waiting]);
  const queue = useMemo(() => buildQueue(waiting ?? [], context, pass), [waiting, context, pass]);
  const cards = useMemo(() => cardsFor(queue, waiting ?? [], scope), [queue, waiting, scope]);
  const card = isLoaded ? cards[0] : undefined;
  const climbGroup = card?.type === 'which-climb' && card.videoIds.length > 1 ? card : null;
  /** Waited since an earlier import, and their log settles them. No run files them, so that takes a tap. */
  const ready = useMemo(
    () => queue.sure.filter((id) => !filedByRun.has(id) && (scope === null || scope.has(id))),
    [queue, filedByRun, scope],
  );

  const skipped = useMemo(() => queue.skipped.filter((id) => scope === null || scope.has(id)), [queue, scope]);

  const unanswered = new Set(isLoaded ? [...cards.flatMap(({ videoIds }) => videoIds), ...skipped] : []);

  const tapped = () => {
    movedOn.current = performance.now();
    setDetour(null);
    setPickedVideo(null);
    setError(null);
    // Only the newest answer can be taken back.
    setLast(null);
    hapticSelection();
  };
  const moveOn = () => {
    tapped();
    setAnswered((count) => count + 1);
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
  const comesBack = (answer: LastAnswer) => {
    if (!answer.isBack) {
      answer.isBack = true;
      setAnswered((count) => Math.max(0, count - 1));
      setSettled((all) => all.filter((id) => !answer.about.includes(id)));
      setLast((now) => (now === answer ? null : now));
    }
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
    if ('skip' in event) {
      counts.current.skipped += 1;
    } else {
      counts.current.answered += 1;
      setSettled((ids) => [...ids, ...about.videoIds]);
    }
    const touched = new Set([...writes.keys(), ...leftToFile(known, after.sure, NOBODYS)]);
    const mineLast: LastAnswer = {
      of: answers,
      said: saidIn(about, event),
      about: about.videoIds,
      clips: 'skip' in event ? [] : latest.current.filter(({ id }) => touched.has(id)),
      before,
      after: after.pass,
      filed: new Map(),
      isBack: false,
    };
    if (![...writes.values()].some(({ kind }) => kind === 'split')) {
      // The parts of a video that was split are videos of their own by now. Each can be removed, and none is taken back.
      setLast(mineLast);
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
    write(step, () => comesBack(mineLast), was);
    const mine = new Set(leftToFile(known, after.sure, filedByRun));
    if (mine.size) {
      write({
        write: async (landed) => {
          // From the library: an answer that this one built on can have failed.
          const sure = sureVideos(await archive.reviewClips(), context, landed).filter(({ clip }) => mine.has(clip.id));
          if (sure.length) {
            await fileHere(archive, acceptedHere(archive, sure, context, about.videoIds), mineLast.filed);
          }
        },
      });
    }
  };

  /** The question is open again, and its videos are as they were before the answer, in the library too. */
  const takeBack = (answer: LastAnswer): boolean => {
    if (answer.isBack || answer.of !== answers || isDoubleTap()) {
      return false;
    }
    tapped();
    comesBack(answer);
    counts.current.takenBack += 1;
    const { clips, before, after, filed, about } = answer;
    const restored = new Map(clips.map((clip) => [clip.id, clip]));
    show([...latest.current.filter(({ id }) => !restored.has(id)), ...clips]);
    const stays = (ids: readonly string[]) => {
      setAnswered((count) => count + 1);
      setSettled((all) => [...all, ...ids]);
    };
    const step: AnswerStep = { change: takingAway(before, after) };
    if (clips.length) {
      step.write = async () => {
        const refused = await takeBackAnswer(archive, clips, filed);
        trackVideoImport(
          videoImportUndone({
            scope: 'answer',
            undone: clips.length - refused.length,
            refused: refused.map(({ reason }) => reason),
          }),
        );
        if (refused.length && archive.current()) {
          stays(refused.map(({ id }) => id));
          setError([...new Set(refused.map(({ reason }) => reason))].map(refusalWords).join(' '));
        }
      };
    }
    write(step, () => stays(about));
    return true;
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
    leftToCheck: unanswered.size,
    position: { index: answered + 1, total: answered + cards.length },
    /** Answered or saved in this visit. Those that wait no longer are in Your videos. */
    settled,
    answer: (answerId: string) => {
      if (!card || isGoneCard(card)) {
        return;
      }
      if (answerId === 'split' && !isDoubleTap()) {
        setDetour({ is: 'split', card, answerId, clipId: card.videoIds[0] });
        return;
      }
      give(card, { cardId: card.id, answerId });
    },
    // The picker replaces the question. On cancel, reopen it at the same thumbnail.
    initialVideoId: pickedVideo && climbGroup?.videoIds.includes(pickedVideo) ? pickedVideo : undefined,
    canChooseForVideo: climbGroup !== null,
    /** Keep both the picker and its answer, including Undo, scoped to the video in view. */
    chooseForVideo: (clipId: string) => {
      if (climbGroup?.videoIds.includes(clipId)) {
        setPickedVideo(clipId);
        give({ ...climbGroup, videoIds: [clipId] }, { cardId: climbGroup.id, answerId: 'other' });
      }
    },
    /** Without a question about it, or before one: their own cuts. */
    adjustSplit: (clipId: string) => {
      if (card && !isGoneCard(card) && card.videoIds.includes(clipId) && !isDoubleTap()) {
        setDetour({ is: 'split', card, answerId: card.type === 'split-video' ? 'split' : null, clipId });
      }
    },
    pickClimb: (picked: AttemptProject) => {
      if (detour?.answerId != null) {
        give(detour.card, { cardId: detour.card.id, answerId: detour.answerId, picked });
        setDetour(null);
      }
    },
    partAdded: (id: string) => setParts((ids) => [...ids, id]),
    /** At least one part is in, so the question about the whole video is answered. */
    splitDone: () => {
      if (detour?.answerId != null) {
        // The parts can have taken the question along with them. Then there is nothing left to answer.
        give(detour.card, { cardId: detour.card.id, answerId: detour.answerId });
      }
      setDetour(null);
      setLast(null);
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
    /** The video leaves Boardsesh. Only after a yes, and there is no way back. */
    remove: (id: string) => {
      if (isDoubleTap() || !latest.current.some((clip) => clip.id === id)) {
        return;
      }
      tapped();
      counts.current.removed += 1;
      show(latest.current.filter((clip) => clip.id !== id));
      write({ write: () => archive.discardReview(id) });
    },
    /**
     * What they said last, until they say something else. Null when there is nothing to take back. `undo` answers
     * whether it did anything.
     */
    last: last && last.of === answers && !last.isBack ? { said: last.said, undo: () => takeBack(last) } : null,
    /** Something else was taken back, and it can have been a video of that answer. */
    forgetLast: () => setLast(null),
    counts,
    readyCount: isLoaded ? ready.length : 0,
    saveReady: () => {
      if (!ready.length || isDoubleTap()) {
        return;
      }
      movedOn.current = performance.now();
      setLast(null);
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
      setLast(null);
      setAnswered(0);
      return unanswered;
    },
  };
}
export type Check = ReturnType<typeof useCheck>;
