import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoPostConfirmed, type VideoPostSurface } from '@boardsesh/analytics';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { videoPlace } from '../../lib/climb-videos/video-place';
import { useIsMetered } from '../../lib/connectivity/metered';
import { trackVideoImport } from '../../lib/track-video-import';
import { sendSlot } from '../../lib/video-post/posted-sends';
import {
  eligibleSend,
  queueSends,
  type ApprovedSend,
  type QueuedSend,
  type SkipReason,
} from '../../lib/video-post/send-batch';
import { useSendBatch } from '../../lib/video-post/use-send-batch';
import { useConfirm } from '../../providers/dialog-provider';
import { useClimbName } from '../attempts/use-climb-name';
import { useMayFetch } from '../attempts/use-may-fetch';
import { opensUpTo } from '../climb-videos/who-watches';
import { useBatchLogs } from './use-batch-logs';
import { useShortAudience } from './use-short-audience';
import { useVideoRules } from './use-video-rules';

/** `asking` is the question that names the climbs, and `posting` everything after a yes. */
export type SendsStage = 'choosing' | 'asking' | 'posting';

/**
 * Several sends on their way to Boardsesh. Each one is approved by itself, with its edit, its log and its board,
 * and nothing leaves the phone until the question about all of them has a yes.
 */
export function useSendsToPost(archive: Archive, clips: readonly Attempt[], surface: VideoPostSurface) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const nameOf = useClimbName();
  const generation = useAuthGeneration();
  const focused = useIsFocused();
  const confirm = useConfirm();
  const mayFetch = useMayFetch();
  const isMetered = useIsMetered();
  const latestMetered = useRef(isMetered);
  latestMetered.current = isMetered;
  const { rulesAccepted, ask: askRules, sheet: rulesSheet } = useVideoRules();
  const [approved, setApproved] = useState<ApprovedSend[]>([]);
  const [receipts, setReceipts] = useState<QueuedSend[]>([]);
  const [skipped, setSkipped] = useState<ReadonlyMap<string, SkipReason>>(new Map());
  const [stage, setStage] = useState<SendsStage>('choosing');
  /** The last one was approved with the same tap, so the question waits until that is in. */
  const [wantsPost, setWantsPost] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const isPosting = stage === 'posting';
  const [rounds, setRounds] = useState(0);
  const told = useMemo(
    () => new Set([...(isPosting ? approved.map(({ attempt }) => attempt.id) : []), ...skipped.keys()]),
    [approved, isPosting, skipped],
  );
  const { rows, selected, changed, chosen, live, occupied } = useSendBatch(clips, approved, receipts, told);
  // Also of one whose video left their photos: its cut can be on its way, and it still goes on that log.
  const { logs, askAgain } = useBatchLogs(approved);
  const latestLogs = useRef(logs);
  latestLogs.current = logs;
  const audiences = useShortAudience();
  // What waits for a new answer about its log keeps none of the others back.
  const order = new Map(clips.map(({ id }, index) => [id, index]));
  const ready = selected
    .filter(({ attempt }) => !logs.get(attempt.id)?.needsReview)
    // Of their pages, whichever they said yes to last.
    .sort((one, other) => (order.get(one.attempt.id) ?? 0) - (order.get(other.attempt.id) ?? 0));
  const flight = useRef<AbortController | null>(null);
  /** A video that has to be asked about again is counted only once. */
  const counted = useRef(new Set<string>());
  const mounted = useRef(false);
  const visible = useRef(false);
  useKeepAwakeWhile(isPosting && focused, 'post-sends');
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    visible.current = focused;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        flight.current?.abort();
      }
    });
    return () => {
      visible.current = false;
      flight.current?.abort();
      sub.remove();
    };
  }, [focused, generation, archive, rulesAccepted]);

  // What they approve here is cut later from the file it is now.
  useLayoutEffect(() => archive.films.hold(), [archive]);

  const current = useCallback(() => mounted.current && archive.current(), [archive]);
  const canStart = useCallback(
    () => current() && visible.current && AppState.currentState === 'active' && !flight.current,
    [current],
  );

  /** One for a climb, and one for a video: it can have been on another climb, with a log for others. */
  const approve = useCallback(
    (send: ApprovedSend) => {
      if (!current() || flight.current) {
        return false;
      }
      const { id } = send.attempt;
      setApproved((before) => [
        ...before.filter(({ attempt }) => attempt.id !== id && sendSlot(attempt) !== sendSlot(send.attempt)),
        send,
      ]);
      setSkipped((before) => new Map([...before].filter(([other]) => other !== id)));
      setFailed(null);
      return true;
    },
    [current],
  );
  const takeBack = useCallback(
    (id: string) => {
      if (current() && !flight.current) {
        const isIt = ({ attempt }: ApprovedSend) => attempt.id === id;
        setApproved((before) => (before.some(isIt) ? before.filter((send) => !isIt(send)) : before));
      }
    },
    [current],
  );

  /** Nobody gets to watch whom the question didn't name. That video waits for the next one. */
  const isLogGood = ({ attempt, log: { audience } }: ApprovedSend, known = latestLogs.current) => {
    const now = known.get(attempt.id);
    if (!now || now.needsReview) {
      return false;
    }
    return audience === 'public' || audience === now.audience || opensUpTo(audience, now.audience) === null;
  };
  const post = async () => {
    if (!canStart() || !rulesAccepted || !ready.length) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    let hasYes = false;
    setFailed(null);
    setStage('asking');
    try {
      const latest = await askAgain(ready, controller.signal);
      if (!current() || controller.signal.aborted) {
        return;
      }
      // For the people that the question names, whatever happens to the logs meanwhile.
      const names = new Map<string, string[]>();
      const asked = ready.flatMap((item) => {
        const { attempt, log, board } = item;
        const now = latest.get(attempt.id);
        if (!now || now.needsReview) {
          return [];
        }
        const who = audiences[now.who];
        // The post names its board, also of one that had no page.
        const place = board && videoPlace(board, attempt.boardName, t);
        // It can have been found since they said yes.
        const name = nameOf((clips.find(({ id }) => id === attempt.id) ?? attempt).climbName);
        names.set(who, [...(names.get(who) ?? []), place ? `${name} (${place})` : name]);
        return [{ ...item, log: { ...log, audience: now.audience } }];
      });
      if (!asked.length) {
        // There is no question to show. The pages hear it from the server later, and the tap wants an answer now.
        const words = t('sendBatch.logChanged');
        setSkipped((before) => new Map([...before, ...ready.map(({ attempt }) => [attempt.id, { words }] as const)]));
        return;
      }
      const yes = await confirm({
        title: t('sendBatch.title', { count: asked.length }),
        message: [...[...names].map(([who, climbs]) => `${who}: ${climbs.join(', ')}`), t('sendBatch.confirm')].join(
          '\n\n',
        ),
        confirmLabel: t('post.post'),
        cancelLabel: common('actions.cancel'),
      });
      if (!yes || !current() || controller.signal.aborted) {
        return;
      }
      const fresh = asked.filter(({ attempt }) => !counted.current.has(attempt.id));
      if (fresh.length) {
        fresh.forEach(({ attempt }) => counted.current.add(attempt.id));
        trackVideoImport(videoPostConfirmed({ count: fresh.length, surface }));
      }
      setSkipped(new Map());
      setStage('posting');
      hasYes = true;
      const refused = new Set<string>();
      await queueSends({
        archive,
        selected: asked,
        generation,
        signal: controller.signal,
        mayFetch,
        // They may leave the Wi-Fi while the question is open, or between two cuts.
        isMetered: () => latestMetered.current,
        isLogGood: (item) => isLogGood(item),
        isLogStillGood: async (item) => {
          const answer = await askAgain([item], controller.signal);
          // The screen can have heard more meanwhile, such as other privacy settings.
          const isGood = isLogGood(item, answer) && isLogGood(item);
          if (!isGood) {
            refused.add(item.attempt.id);
          }
          return isGood;
        },
        onLogSaved: (id, on) =>
          setApproved((before) =>
            before.map((item) =>
              item.attempt.id === id
                ? { ...item, log: { ...item.log, uuid: on.uuid, isSavedHere: true, settle: async () => on } }
                : item,
            ),
          ),
        onQueued: (item) => {
          if (!current()) {
            return;
          }
          setReceipts((before) => [...before, item]);
          setApproved((before) => before.filter((other) => other.attempt.id !== item.attempt.id));
        },
        onSkipped: (id, reason) => {
          const isLogChanged = refused.has(id) || asked.some((item) => item.attempt.id === id && !isLogGood(item));
          const why = reason === 'other' && isLogChanged ? { words: t('sendBatch.logChanged') } : reason;
          setSkipped((before) => new Map(before).set(id, why));
        },
      });
    } catch {
      if (current() && !controller.signal.aborted) {
        setFailed(t('archivePublish.failed'));
      }
    } finally {
      flight.current = null;
      if (current()) {
        setStage('choosing');
        if (hasYes) {
          setRounds((before) => before + 1);
        }
      }
    }
  };

  // Acceptance closes its own sheet first. The next, separate prompt must use
  // today's rules and the still-visible selection, even after a refetch.
  const latestPost = useRef(post);
  useLayoutEffect(() => {
    latestPost.current = post;
  });
  useEffect(() => {
    if (!wantsPost) {
      return;
    }
    setWantsPost(false);
    if (rulesAccepted) {
      void latestPost.current();
    } else {
      askRules(() => void latestPost.current());
    }
  }, [wantsPost, rulesAccepted, askRules]);

  /** Why one is still here, in words. */
  const problemOf = (id: string): string | null => {
    const why = changed.has(id) ? 'changed' : skipped.get(id);
    if (typeof why === 'object') {
      return why.words;
    }
    if (why !== 'changed' && approved.some(({ attempt }) => attempt.id === id) && logs.get(id)?.needsReview) {
      return t('sendBatch.logChanged');
    }
    return why
      ? {
          changed: t('sendBatch.changed'),
          'not-cropped': t('post.notCropped'),
          'phone-full': t('sent.reason.phoneFull'),
          other: t('sendBatch.skipped'),
        }[why]
      : null;
  };
  const slotsReady = new Set(ready.map(({ attempt }) => attempt.id));
  return {
    stage,
    /** How often the queue got to the end of what they said yes to, whatever came of it. */
    rounds,
    failed,
    rulesSheet,
    /** The ones that can still be posted. Another video of a climb that has one now can't. */
    open: rows.filter((clip) => eligibleSend(clip) && !live.has(clip.id) && !occupied(clip)),
    /** Everything they said yes to so far that isn't in the queue. */
    approved,
    receipts,
    live,
    chosenFor: (id: string) => chosen.get(id) ?? null,
    isReady: (id: string) => slotsReady.has(id),
    /** Its log is gone, so it opens without one. */
    isLogGone: (id: string) => chosen.get(id)?.log.uuid != null && logs.get(id)?.needsReview === true,
    readyCount: ready.length,
    problemOf,
    whoOf: (id: string) => logs.get(id)?.who ?? null,
    approve,
    takeBack,
    post: useCallback(() => setWantsPost(true), []),
    /** What is in the queue already goes on from there. */
    stop: useCallback(() => flight.current?.abort(), []),
  };
}

export type SendsToPost = ReturnType<typeof useSendsToPost>;
