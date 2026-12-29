import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildQueue, newPass, nextQueue, sureVideos } from '../../lib/attempts/check-questions/queue';
import type { AnswerEvent, CheckPass } from '../../lib/attempts/check-questions/types';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { idsToSort, type ImportRun } from '../../lib/attempts/import-pipeline/state';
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
import { acceptedReadings } from '../../lib/attempts/review-groups';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { useCheckContext } from './use-check-context';
import { useWaitingClips } from './use-waiting-clips';

type Options = {
  archive: Archive;
  run: ImportRun | null;
  /** Only the videos of the run. Otherwise everything that waits. */
  isAboutRun: boolean;
  hidden?: ReadonlySet<string>;
  session?: ReviewSession;
};
/** Over the question: the climbs to choose from, or the video on its way into parts. */
export type CheckDetour = {
  is: 'climbs' | 'split';
  cardId: string;
  answerId: string;
  /** Of the card, which can be gone by the time that they come back. */
  videoIds: readonly string[];
};

/** The questions of a visit, one after the other. `check-questions/` has all of the rules. */
export function useCheck({ archive, run, isAboutRun, hidden, session }: Options) {
  const { t } = useTranslation('video');
  const { clips: waiting, latest, show, hold } = useWaitingClips(archive);
  const { context, isReading } = useCheckContext(archive, run, waiting ?? latest.current, session);
  const [pass, setPass] = useState<CheckPass>(newPass);
  /** The newest one. A quick second tap comes before the next render. */
  const latestPass = useRef(pass);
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
  const scope = useMemo(() => {
    if (isAboutRun) {
      return new Set([...ofRun, ...parts]);
    }
    return hidden ? new Set(latest.current.map(({ id }) => id).filter((id) => !hidden.has(id))) : null;
    // `waiting` changes with `latest`.
  }, [isAboutRun, ofRun, parts, hidden, latest, waiting]);
  const queue = useMemo(() => buildQueue(waiting ?? [], context, pass), [waiting, context, pass]);
  const cards = useMemo(() => cardsFor(queue, waiting ?? [], scope), [queue, waiting, scope]);
  const card = isLoaded ? cards[0] : undefined;
  /** Waited since an earlier import, and their log settles them. No run files them, so that takes a tap. */
  const ready = useMemo(
    () => queue.sure.filter((id) => !filedByRun.has(id) && (scope === null || scope.has(id))),
    [queue, filedByRun, scope],
  );

  const skipped = useMemo(() => queue.skipped.filter((id) => scope === null || scope.has(id)), [queue, scope]);

  const keep = useCallback((next: CheckPass) => {
    latestPass.current = next;
    setPass(next);
  }, []);
  const moveOn = () => {
    movedOn.current = performance.now();
    setAnswered((count) => count + 1);
    setDetour(null);
    setError(null);
    hapticSelection();
  };
  const isDoubleTap = () => performance.now() - movedOn.current < doubleTapMs;

  /** On screen at once, and written behind it. A write that fails brings the card back. */
  const write = (work: () => Promise<void>, before: CheckPass) => {
    const release = hold();
    void work()
      .catch(() => {
        if (archive.current()) {
          keep(before);
          setAnswered((count) => Math.max(0, count - 1));
          setError(t('attempts.changeFailed'));
        }
      })
      .finally(() => void release());
  };

  const give = (event: AnswerEvent) => {
    if (!card || isGoneCard(card) || isDoubleTap()) {
      return;
    }
    const before = latestPass.current;
    const { queue: after, videos, writes } = nextQueue(queue, event, latest.current, context, before);
    if (!writes.size) {
      return;
    }
    if ([...writes.values()].some(({ kind }) => kind === 'pick-climb')) {
      const answerId = 'answerId' in event ? event.answerId : '';
      setDetour({ is: 'climbs', cardId: event.cardId, answerId, videoIds: card.videoIds });
      return;
    }
    const known = sureVideos(latest.current, context, before).map(({ clip }) => clip.id);
    moveOn();
    if (!('skip' in event)) {
      setSettled((ids) => [...ids, ...card.videoIds]);
    }
    keep(after.pass);
    const patches = [...writes].flatMap(([id, one]) => {
      const patch = patchFor(one);
      return patch ? [{ id, patch }] : [];
    });
    show(videos);
    write(async () => {
      for (const { id, patch } of patches) {
        await archive.updateReview([id], patch);
      }
      // After the write, so that the run looks at the answer and not at what was there before.
      importPipeline.setPass(latestPass.current);
      const mine = new Set(leftToFile(known, after.sure, filedByRun));
      if (mine.size) {
        const sure = sureVideos(videos, context, after.pass).filter(({ clip }) => mine.has(clip.id));
        await archive.finishReview([...mine], acceptedReadings(sure));
      }
    }, before);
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
      if (!card) {
        return;
      }
      if (answerId === 'split' && !isDoubleTap()) {
        setDetour({ is: 'split', cardId: card.id, answerId, videoIds: card.videoIds });
        return;
      }
      give({ cardId: card.id, answerId });
    },
    pickClimb: (picked: AttemptProject) => {
      if (detour) {
        give({ cardId: detour.cardId, answerId: detour.answerId, picked });
        setDetour(null);
      }
    },
    partAdded: (id: string) => setParts((ids) => [...ids, id]),
    /** At least one part is in, so the question about the whole video is answered. */
    splitDone: () => {
      if (detour) {
        // The parts can have taken the question along with them. Then there is nothing left to answer.
        give({ cardId: detour.cardId, answerId: detour.answerId });
        setDetour(null);
      }
    },
    leaveDetour: useCallback(() => setDetour(null), []),
    skip: () => {
      if (!card || isDoubleTap()) {
        return;
      }
      if (isGoneCard(card)) {
        moveOn();
        keep(skipVideo(latestPass.current, card.videoIds[0]));
        return;
      }
      give({ cardId: card.id, skip: true });
    },
    /** Only for a video whose file is gone: there is nothing left of it but its row. */
    remove: () => {
      if (!card || !isGoneCard(card) || isDoubleTap()) {
        return;
      }
      const [id] = card.videoIds;
      const before = latestPass.current;
      moveOn();
      show(latest.current.filter((clip) => clip.id !== id));
      write(() => archive.discardReview(id), before);
    },
    readyCount: isLoaded ? ready.length : 0,
    saveReady: () => {
      if (!ready.length || isDoubleTap()) {
        return;
      }
      movedOn.current = performance.now();
      const mine = new Set(ready);
      const sure = sureVideos(latest.current, context, latestPass.current).filter(({ clip }) => mine.has(clip.id));
      setSettled((ids) => [...ids, ...ready]);
      show(latest.current.filter(({ id }) => !mine.has(id)));
      write(async () => {
        await archive.finishReview(ready, acceptedReadings(sure));
      }, latestPass.current);
    },
    again: () => {
      keep(askAgain(latestPass.current));
      setAnswered(0);
      importPipeline.setPass(latestPass.current);
    },
  };
}
export type Check = ReturnType<typeof useCheck>;
