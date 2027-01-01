import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoPostConfirmed, type VideoPostSurface } from '@boardsesh/analytics';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { sizedWall, videoPlace } from '../../lib/climb-videos/video-place';
import { trackVideoImport } from '../../lib/track-video-import';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend, type ApprovedSend } from '../../lib/video-post/send-batch';
import { notifyArchive } from '../../lib/attempts/changes';
import { unverifiedSends, type BatchChoice } from '../../lib/video-post/batch-choice';
import { useSendBatch } from '../../lib/video-post/use-send-batch';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useChoose } from '../../providers/dialog-provider';
import { useClimbName } from '../attempts/use-climb-name';
import { useBatchFetchPermission } from '../attempts/use-may-fetch';
import { sendJobs } from './send-jobs';
import { useBatchLogs } from './use-batch-logs';
import { useShortAudience } from './use-short-audience';
import { useVideoRules } from './use-video-rules';

/**
 * Several sends on their way to Boardsesh. Each one is approved by itself, with its edit, its log and its board,
 * and nothing leaves the phone until the question about all of them has a yes. After that yes none of them needs
 * this screen, and `onPosted` closes it.
 */
export function useSendsToPost(
  archive: Archive,
  clips: readonly Attempt[],
  surface: VideoPostSurface,
  onPosted: () => void,
) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const nameOf = useClimbName();
  const generation = useAuthGeneration();
  const focused = useIsFocused();
  const choose = useChoose();
  const fetchPermission = useBatchFetchPermission();
  const { rulesAccepted, ask: askRules, sheet: rulesSheet } = useVideoRules();
  const [approved, setApproved] = useState<BatchChoice[]>([]);
  /** Left out of the question, because its log or who can see that changed right before it. */
  const [logChanged, setLogChanged] = useState<ReadonlySet<string>>(new Set());
  // The batch reader retains the same snapshot across failed reads. Only a fresh read clears this block.
  const [failedRead, setFailedRead] = useState<{ clips: readonly Attempt[]; ids: ReadonlySet<string> }>();
  const displayed = useRef(clips);
  const unverified = (id: string) => failedRead?.clips === clips && failedRead.ids.has(id);
  /** The question that names the climbs is on its way, or up. */
  const [isAsking, setAsking] = useState(false);
  /** The last one was approved with the same tap, so the question waits until that is in. */
  const [wantsPost, setWantsPost] = useState(false);
  const { rows, selected, changed, chosen, occupied } = useSendBatch(clips, approved, logChanged);
  // Also of one whose video left their photos: it still goes on that log.
  const { logs, askAgain } = useBatchLogs(approved);
  const audiences = useShortAudience();
  // What waits for a new answer about its log keeps none of the others back.
  const order = new Map(clips.map(({ id }, index) => [id, index]));
  const ready = selected
    .filter(({ attempt }) => !logs.get(attempt.id)?.needsReview)
    // Of their pages, whichever they said yes to last.
    .sort((one, other) => (order.get(one.attempt.id) ?? 0) - (order.get(other.attempt.id) ?? 0));
  const question = useRef<{ controller: AbortController; sends: readonly ApprovedSend[] } | null>(null);
  // An answer about an earlier selection must not queue its old edit or skip a new finish reminder.
  useLayoutEffect(() => {
    const pending = question.current;
    if (pending?.sends.some((send) => chosen.get(send.attempt.id) !== send)) {
      pending.controller.abort();
    }
  }, [chosen]);
  const mounted = useRef(false);
  const visible = useRef(false);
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
        question.current?.controller.abort();
      }
    });
    return () => {
      visible.current = false;
      question.current?.controller.abort();
      sub.remove();
    };
  }, [focused, generation, archive, rulesAccepted]);

  // What they approve here is cut later from the file it is now.
  useLayoutEffect(() => archive.films.hold(), [archive]);

  const current = useCallback(() => mounted.current && archive.current(), [archive]);
  const canStart = useCallback(
    () => current() && visible.current && AppState.currentState === 'active' && !question.current,
    [current],
  );

  /** One for a climb, and one for a video: it can have been on another climb, with a log for others. */
  const approve = useCallback(
    (send: BatchChoice) => {
      if (!current() || question.current) {
        return false;
      }
      const { id } = send.attempt;
      setApproved((before) => [
        ...before.filter(({ attempt }) => attempt.id !== id && sendSlot(attempt) !== sendSlot(send.attempt)),
        send,
      ]);
      setLogChanged((before) => new Set([...before].filter((other) => other !== id)));
      return true;
    },
    [current],
  );
  const takeBack = useCallback(
    (id: string) => {
      if (current() && !question.current) {
        const isIt = ({ attempt }: ApprovedSend) => attempt.id === id;
        setApproved((before) => (before.some(isIt) ? before.filter((send) => !isIt(send)) : before));
      }
    },
    [current],
  );

  /** The question about these, for the people that it names whatever happens to the logs meanwhile. */
  const askAbout = async (sends: readonly BatchChoice[], latest: Awaited<ReturnType<typeof askAgain>>) => {
    const names = new Map<string, string[]>();
    const asked = sends.flatMap((item) => {
      const { attempt, log, board, wallSize } = item;
      const now = latest.get(attempt.id);
      if (!now || now.needsReview) {
        return [];
      }
      const who = audiences[now.who];
      // The post names its board, also of one that had no page.
      const place = wallSize
        ? sizedWall(attempt.boardName, attempt.layoutId, wallSize)
        : board && videoPlace(board, attempt.boardName, t);
      // It can have been found since they said yes.
      const name = nameOf((clips.find(({ id }) => id === attempt.id) ?? attempt).climbName);
      names.set(who, [...(names.get(who) ?? []), place ? `${name} (${place})` : name]);
      return [{ ...item, log: { ...log, audience: now.audience } }];
    });
    if (!asked.length) {
      return { asked, choice: 'cancel' };
    }
    const choice = await choose({
      title: t('sendBatch.title', { count: asked.length }),
      message: [...[...names].map(([who, climbs]) => `${who}: ${climbs.join(', ')}`), t('sendBatch.confirm')].join(
        '\n\n',
      ),
      options: [
        { value: 'cancel', label: common('actions.cancel'), cancel: true },
        { value: 'wifi', label: t('sendBatch.postOnWifi') },
        { value: 'now', label: t('sent.postNow') },
      ],
      cancelValue: 'cancel',
    });
    return { asked, choice };
  };
  const post = async () => {
    if (!canStart() || !rulesAccepted || !ready.length) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    question.current = { controller, sends: ready };
    setAsking(true);
    try {
      const latest = await askAgain(ready, signal);
      if (!current() || signal.aborted) {
        return;
      }
      const { asked, choice } = await askAbout(ready, latest);
      if (!asked.length) {
        // There is no question to show. The pages hear it from the server later, and the tap wants an answer now.
        setLogChanged(new Set(ready.map(({ attempt }) => attempt.id)));
        return;
      }
      if ((choice !== 'now' && choice !== 'wifi') || !current() || signal.aborted) {
        return;
      }
      const missing = await unverifiedSends(archive, asked);
      if (!current() || signal.aborted) {
        return;
      }
      if (missing.length) {
        setFailedRead({ clips: displayed.current, ids: new Set(missing) });
        notifyArchive();
        return;
      }
      trackVideoImport(videoPostConfirmed({ count: asked.length, surface }));
      const batch = { archive, generation, fetchPermission, waitForWifi: choice === 'wifi', askLogs: askAgain, t };
      const jobs = sendJobs({ ...batch, sends: asked });
      // Their yes was about all of them, so one that the question couldn't name doesn't go without a word.
      const isAsked = new Set(asked.map(({ attempt }) => attempt.id));
      const others = ready.filter(({ attempt }) => !isAsked.has(attempt.id));
      const left = sendJobs({ ...batch, sends: others });
      const problem = { words: t('sendBatch.logChanged'), canTryAgain: false };
      videoPostActions.add([...jobs, ...left.map((job) => ({ ...job, problem }))]);
      onPosted();
    } finally {
      question.current = null;
      if (current()) {
        setAsking(false);
      }
    }
  };

  // Acceptance closes its own sheet first. The next, separate prompt must use
  // today's rules and the still-visible selection, even after a refetch.
  const latestPost = useRef(post);
  useLayoutEffect(() => {
    displayed.current = clips;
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
    if (changed.has(id)) {
      return t('sendBatch.changed');
    }
    if (unverified(id) && chosen.has(id)) {
      return t('turns.failed');
    }
    const isApproved = chosen.has(id);
    return logChanged.has(id) || (isApproved && logs.get(id)?.needsReview) ? t('sendBatch.logChanged') : null;
  };
  const slotsReady = new Set(ready.map(({ attempt }) => attempt.id));
  return {
    isAsking,
    // A stale automatic choice must not turn into a manual approval of an old frame.
    blocked: (id: string) => unverified(id) && chosen.get(id)?.isAutomatic === true,
    rulesSheet,
    /** The ones that can still be posted. Another video of a climb that has one now can't. */
    open: useMemo(() => rows.filter((clip) => eligibleSend(clip) && !occupied(clip)), [rows, occupied]),
    /** Everything they said yes to so far. */
    approved,
    chosenFor: (id: string) => chosen.get(id) ?? null,
    isReady: (id: string) => slotsReady.has(id),
    /** Its log is gone, so it opens without one. */
    isLogGone: (id: string) => chosen.get(id)?.log.uuid != null && logs.get(id)?.needsReview === true,
    readyCount: ready.length,
    problemOf,
    approve,
    takeBack,
    post: useCallback(() => setWantsPost(true), []),
  };
}

export type SendsToPost = ReturnType<typeof useSendsToPost>;
