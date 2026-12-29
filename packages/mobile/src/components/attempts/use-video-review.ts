import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoSortSaved } from '@boardsesh/analytics';
import { importJob, isImporting } from '../../lib/attempts/import-job-state';
import type { ReviewClip } from '../../lib/attempts/review';
import {
  acceptedReadings,
  groupReadings,
  nextReviewClip,
  readClips,
  type ReadClip,
} from '../../lib/attempts/review-groups';
import { canBeInCloud } from '../../lib/attempts/cloud-video';
import type { LoggedSend } from '../../lib/attempts/match-clips';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { endingScan } from '../../lib/attempts/ending-scan-engine';
import { canCheckEndings, useEndingScan } from '../../lib/attempts/use-ending-scan';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { hapticSelection, hapticSuccess } from '../../lib/haptics';
import { trackVideoImport } from '../../lib/track-video-import';
import type { ReviewIntent } from './open-review';
import type { SavedReview } from './ReviewSaved';
import { savedReview } from './saved-review';
import { useArrival } from './use-arrival';
import { sameTurnSource, useBatchTurns } from './use-batch-turns';
import type { TurnSuggestions } from '../../lib/attempts/turns';
import { useReviewClips } from './use-review-clips';
import { useSteadyOrder } from './use-steady-order';

type Watching = {
  screen: 'play';
  id: string;
  /** The only video opens by itself, so leaving it leaves the review. */
  isAlone?: boolean;
  /** After Undo trim, play from the start until the user leaves this video. */
  showOriginal?: boolean;
  /** Discard a draft if the owner or the source changes while it's open. */
  splitting?: { owner: ReviewIntent['archive']; source: ReviewClip; suggestions?: TurnSuggestions };
};
type Place =
  | { screen: 'list' }
  | Watching
  | { screen: 'choose'; ids: readonly string[]; from: { screen: 'list' } | Watching }
  | { screen: 'saved'; saved: SavedReview };
type Edit = Pick<ReviewClip, 'id' | 'project' | 'outcome'>;
/** How the videos were, and where the climber was looking at them. */
type Undo = { edits: readonly Edit[]; from: { screen: 'list' } | Watching };
const list = { screen: 'list' } as const;
const choice = { screen: 'choose' } as const;
/** A second tap of a double tap was never meant for the next video. */
const doubleTapMs = 400;
const before = ({ id, project, outcome }: ReviewClip): Edit => ({ id, project, outcome });

export function useVideoReview(intent: ReviewIntent, focused: boolean, onClose: () => void) {
  const { archive, session } = intent;
  const { t } = useTranslation('video');
  const inbox = useReviewClips(intent, focused, onClose);
  const { clips, setClips, loaded, before: known, job, run: write, active, isLocked, clearError, recover } = inbox;
  const { matches, outcomes, logs, sends, since, loading, recent } = useReviewMatches(archive, clips, session);
  const { moment, isReading } = useArrival({
    job,
    count: clips.length,
    isOpening: inbox.isOpening,
    isLoaded: loaded,
    hasError: inbox.error !== undefined,
    isMatching: loading,
  });
  const [asked, setPlace] = useState<Place>(list);
  const [advanceFrom, setAdvanceFrom] = useState<{ place: Place; id: string }>();
  const [last, setLast] = useState<Undo>();
  const times = useRef(new Map<string, { seconds: number; sourceRevision?: number; version?: string }>());
  const skipped = useRef(new Set<string>());
  const settled = useRef(false);
  /** Sends logged from a saved screen. The logbook on hand can take a while to show them. */
  const loggedHere = useRef<LoggedSend[]>([]);
  const movedOn = useRef(-Infinity);
  const latest = useRef(new Map<string, symbol>());
  /** From the first answer on, the climber knows their way and no video opens by itself. */
  const run = useCallback(
    (operation: () => Promise<void>, failure: string) => {
      settled.current = true;
      return write(operation, failure);
    },
    [write],
  );

  const isGone =
    (asked.screen === 'play' && !clips.some((clip) => clip.id === asked.id)) ||
    (asked.screen === 'choose' && !clips.some((clip) => asked.ids.includes(clip.id)));
  const place = isGone ? list : asked;
  const isAlone = place.screen === 'play' && !!place.isAlone && clips.length === 1;
  const draft = place.screen === 'play' ? place.splitting : undefined;
  const splitting = draft?.owner === archive && clips.some((clip) => sameTurnSource(clip, draft.source));
  const [isSaving, setIsSaving] = useState(false);
  const endings = useEndingScan(
    archive,
    clips,
    // The check goes on when the climber leaves the review, once there is a list of tasks to see it in.
    (focused || isLongTasksOn()) &&
      !splitting &&
      (place.screen === 'list' || isAlone) &&
      !inbox.busy &&
      !isImporting(job),
    outcomes,
    isLocked,
    {
      // Save files the others meanwhile. With no list of tasks nothing shows the check beside what was saved.
      goesOn: isSaving || (place.screen === 'saved' && isLongTasksOn()),
      openId: place.screen === 'play' ? place.id : undefined,
    },
  );
  const defaults = endings?.defaults ?? outcomes;
  const hints = endings?.hints;
  const playbackLengths = endings?.playbackLengths;
  const readings = useMemo(
    () => readClips(clips, matches, defaults, hints, playbackLengths),
    [clips, matches, defaults, hints, playbackLengths],
  );
  const groups = useMemo(
    () => groupReadings(readings, matches, (tickUuid) => logs.get(tickUuid)?.at, session),
    [readings, matches, logs, session],
  );
  const inList = useMemo(() => groups.flatMap((group) => group.clips), [groups]);
  /** As the list shows them, so the pages of the player go the same way. Also behind a climb choice it stays open. */
  const ordered = useSteadyOrder(inList, (place.screen === 'choose' ? place.from : place).screen === 'play');
  const index = place.screen === 'play' ? ordered.findIndex(({ clip }) => clip.id === place.id) : -1;
  const reading: ReadClip | undefined = ordered[index];
  const remembered = reading && times.current.get(reading.clip.id);
  const sameVideo =
    remembered &&
    remembered.sourceRevision === reading?.clip.sourceRevision &&
    remembered.version === reading?.clip.version;
  const selectedTrims = endings?.trims?.selected;
  const preview = reading && selectedTrims?.get(reading.clip.id);
  const ending = reading && endings?.hints.get(reading.clip.id);
  const replay = place.screen === 'play' && place.showOriginal ? undefined : ending?.loop;
  const endingLoop = preview ? ([preview.startMs / 1000, preview.endMs / 1000] as const) : replay;
  // A remembered time from before the scan can be outside a review-only loop.
  const restartLoop = !!preview || (ending?.needsConfirmation && !!ending.loop);
  const chosen = place.screen === 'choose' ? ordered.filter(({ clip }) => place.ids.includes(clip.id)) : [];
  const trims = endings?.trims;
  const changeTrim =
    place.screen === 'play' && reading && trims?.offered.has(reading.clip.id)
      ? () => {
          if (!focused || !active() || isLocked()) {
            return;
          }
          times.current.delete(reading.clip.id);
          setPlace({ ...place, showOriginal: !!preview });
          trims.choose(reading.clip.id, !preview);
        }
      : undefined;
  /** What Save files now. The video that is being read waits for the next one. */
  const count = readings.filter(({ isReady, clip }) => isReady && clip.id !== endings?.readingId).length;

  // A list of one is a detour, so a single video opens at once. Never more than once, and never
  // while more are coming.
  const only = clips.length === 1 ? clips[0] : undefined;
  useEffect(() => {
    if (settled.current || !loaded || !clips.length || isImporting(job)) {
      return;
    }
    if (only && known.has(only.id) && !job) {
      return;
    }
    settled.current = true;
    if (only && !only.missing && !job) {
      setPlace({ screen: 'play', id: only.id, isAlone: true });
    }
  }, [known, clips.length, job, loaded, only]);

  const go = useCallback(
    (to: Place) => {
      if (isLocked()) {
        return;
      }
      settled.current = true;
      clearError();
      setPlace(to);
    },
    [clearError, isLocked],
  );
  const watch = useCallback((id: string) => go({ screen: 'play', id }), [go]);
  const restartEnding = useCallback(
    (id: string) => {
      if (hints?.get(id)?.loop) {
        times.current.delete(id);
      }
    },
    [hints],
  );
  const watchEnding = useCallback(
    (id: string) => {
      if (isLocked()) {
        return;
      }
      restartEnding(id);
      watch(id);
    },
    [watch, restartEnding, isLocked],
  );
  const showList = useCallback(() => go(list), [go]);
  const batchTurns = useBatchTurns({
    archive,
    inbox,
    endings,
    enabled: focused && place.screen === 'list' && !isReading && !inbox.gate.step,
    open: (source, suggestions) =>
      go({
        screen: 'play',
        id: source.id,
        splitting: { owner: archive, source, suggestions },
      }),
  });
  // A fresh single import opens directly in the player. Hand the scan to
  // the list so stop, retry and preview work exactly as in a batch.
  const hasSingle = focused && isAlone;
  const checkSingle =
    hasSingle && endings?.enabled && endings.checked < endings.total
      ? () => {
          if (!active() || isLocked()) {
            return;
          }
          showList();
          void endings.start();
        }
      : undefined;
  // Answering one take can clear the suggested Send on another. Choose the
  // next replay from the updated list before the player paints another frame.
  useLayoutEffect(() => {
    if (advanceFrom === undefined) {
      return;
    }
    setAdvanceFrom(undefined);
    // A swipe or Back can arrive after Skip in the same render.
    if (place !== advanceFrom.place) {
      return;
    }
    const next = nextReviewClip(ordered, advanceFrom.id, skipped.current, hints);
    if (next) {
      restartEnding(next.clip.id);
    }
    setPlace(next ? { screen: 'play', id: next.clip.id } : list);
  }, [advanceFrom, place, ordered, hints, restartEnding]);

  const edit = async (ids: readonly string[], patch: Partial<Edit>) => {
    await archive.updateReview(ids, patch);
    if (!active()) {
      return false;
    }
    setClips((all) => all.map((clip) => (ids.includes(clip.id) ? { ...clip, ...patch } : clip)));
    return true;
  };
  const failed = t('attempts.changeFailed');

  const mark = (outcome: Attempt['outcome']) => {
    if (!reading || place.screen !== 'play' || performance.now() - movedOn.current < doubleTapMs) {
      return;
    }
    const { clip, project } = reading;
    void run(async () => {
      // The climb on screen is part of the answer, also when it was only suggested.
      if (await edit([clip.id], { outcome, project })) {
        setLast({ edits: [before(clip)], from: place });
        movedOn.current = performance.now();
        if (project) {
          setAdvanceFrom({ place, id: clip.id });
        } else {
          setPlace({ ...choice, ids: [clip.id], from: place });
        }
      }
    }, failed);
  };
  /** Shown at once and written behind it, so a row of quick taps down the list never has to wait. */
  const flip = useCallback(
    ({ clip, project }: ReadClip, outcome: Attempt['outcome']) => {
      if (clip.missing || isLocked()) {
        return;
      }
      const { id } = clip;
      const next = { project, outcome };
      const mine = Symbol(id);
      const show = () => {
        // A tap that came later, or a list read before this one was written, has to end up right.
        if (active() && latest.current.get(id) === mine) {
          setClips((all) => all.map((item) => (item.id === id ? { ...item, ...next } : item)));
        }
      };
      settled.current = true;
      latest.current.set(id, mine);
      hapticSelection();
      clearError();
      setLast(undefined);
      show();
      void archive.updateReview([id], next).then(show, () => recover(failed));
    },
    [active, archive, clearError, failed, isLocked, recover, setClips],
  );
  const choose = (project: AttemptProject) => {
    if (place.screen !== 'choose') {
      return;
    }
    const { ids, from } = place;
    // The answer that led to this question is taken back together with the climb.
    const marked =
      from.screen === 'play' && last?.from.screen === 'play' && last.from.id === from.id ? last : undefined;
    const undone = marked ?? { edits: chosen.map(({ clip }) => before(clip)), from };
    void run(async () => {
      if (!(await edit(ids, { project }))) {
        return;
      }
      setLast(undone);
      const isAnswered = chosen.every(({ clip }) => clip.outcome !== null);
      if (from.screen === 'play' && isAnswered) {
        setAdvanceFrom({ place, id: from.id });
      } else {
        setPlace(from);
      }
    }, failed);
  };
  const undo = () => {
    if (!last) {
      return;
    }
    void run(async () => {
      for (const { id, project, outcome } of last.edits) {
        if (!(await edit([id], { project, outcome }))) {
          return;
        }
      }
      setPlace(last.from);
      setLast(undefined);
    }, failed);
  };
  const remove = () => {
    if (!reading) {
      return;
    }
    const { id } = reading.clip;
    const then = ordered[index + 1] ?? ordered[index - 1];
    void run(async () => {
      await archive.discardReview(id);
      times.current.delete(id);
      // Read again: more can have landed since the question was asked.
      const remaining = await inbox.load();
      if (!remaining) {
        return;
      }
      setLast(undefined);
      if (!remaining.length && !isImporting(importJob())) {
        return onClose();
      }
      setPlace(then ? { screen: 'play', id: then.clip.id } : list);
    }, failed);
  };
  const finish = () => {
    // Asked now: the check can be further than what is on screen.
    const accepted = acceptedReadings(
      readings.filter(({ clip }) => !endingScan.isBeingRead(clip.id)),
      selectedTrims,
    );
    if (!accepted.size) {
      return;
    }
    setIsSaving(true);
    const saving = run(async () => {
      try {
        await archive.finishReview([...accepted.keys()], accepted);
      } catch {
        // The transaction rolled back. Recheck file availability before another save.
        await inbox.load();
        throw new Error('Review not saved');
      }
      const matched = [...accepted.values()].filter(({ project }) => project?.tickUuid != null).length;
      trackVideoImport(videoSortSaved({ saved: accepted.size, left: clips.length - accepted.size, matched }));
      if (!active()) {
        return;
      }
      const filed = clips.filter(({ id }) => accepted.has(id));
      filed.forEach(({ id }) => times.current.delete(id));
      setClips((all) => all.filter(({ id }) => !accepted.has(id)));
      setLast(undefined);
      // Half a logbook would ask for sends that are in the other half.
      const book = { sends: [...sends, ...loggedHere.current], since };
      setPlace({ screen: 'saved', saved: savedReview(filed, book) });
      hapticSuccess();
    }, failed);
    void saving.then(() => active() && setIsSaving(false));
  };

  return {
    clips,
    groups,
    ordered,
    matches,
    logs,
    recent,
    /** The logbook is still being read, so the suggestions are not complete. */
    loading,
    /** What the list still waits for. Null once it is up. */
    arrival: moment,
    /** The list is up before the logbook answered. */
    isReading,
    loaded,
    place,
    index,
    reading,
    chosen,
    count,
    job,
    busy: inbox.busy,
    error: inbox.error,
    canAdd: inbox.canAdd,
    gate: inbox.gate,
    add: inbox.add,
    stop: () => inbox.stop(place.screen !== 'saved'),
    canUndo: !!last,
    undo,
    watch,
    watchEnding,
    endings,
    /** Before the videos are here every one of them can still be checked. */
    hasCheck: clips.length ? !!endings || clips.some(canBeInCloud) : canCheckEndings(),
    checkSingle,
    changeTrim,
    trimmed: !!preview,
    showList,
    splitting,
    batchTurns,
    turnSuggestions: splitting ? draft.suggestions : undefined,
    findTurns: () => {
      if (place.screen === 'play' && reading && focused && active() && !isImporting(job) && !endings?.isRunning()) {
        go({ ...place, splitting: { owner: archive, source: reading.clip } });
      }
    },
    partAdded: (part: ReviewClip) => {
      if (active() && reading) {
        const original = reading.clip.id;
        // The catalog stores the same flag. Cover the interval before its refresh arrives.
        setClips((current) =>
          current.map((clip) =>
            clip.id === original || clip.id === part.id ? { ...clip, needsConfirmation: true } : clip,
          ),
        );
        setLast(undefined);
      }
    },
    flip,
    mark,
    choose,
    remove,
    finish,
    noteLogged: useCallback((send: LoggedSend) => void loggedHere.current.push(send), []),
    skip: () => {
      if (reading && !isLocked()) {
        clearError();
        skipped.current.add(reading.clip.id);
        setAdvanceFrom({ place, id: reading.clip.id });
      }
    },
    chooseFor: useCallback(
      (ids: readonly string[]) => go({ ...choice, ids, from: place.screen === 'play' ? place : list }),
      [go, place],
    ),
    endingLoop,
    initialTime: sameVideo && !restartLoop ? remembered.seconds : 0,
    /** A page that goes says where they were in its video, and by then the next one can be in front. */
    remember: (seconds: number, left: ReviewClip | undefined = reading?.clip) => {
      if (left) {
        const { id, sourceRevision, version } = left;
        times.current.set(id, { seconds, sourceRevision, version });
      }
    },
    isAlone,
    /** What the video filmed before this one shows, as the list has it. */
    climbBefore: (id: string) => readings[readings.findIndex(({ clip }) => clip.id === id) - 1]?.project,
    back: () => {
      if (isLocked()) {
        return;
      }
      if (place.screen === 'play' && splitting) {
        go(draft?.suggestions ? list : { ...place, splitting: undefined });
      } else if (place.screen === 'choose') {
        go(place.from);
      } else if (place.screen === 'play' && !isAlone) {
        go(list);
      } else {
        onClose();
      }
    },
  };
}

export type VideoReview = ReturnType<typeof useVideoReview>;
