// Posting videos as one long-running task: everything the climber is posting, from the first video on its way to the
// last. It reads what Your videos reads (`posting-now.ts`) and decides nothing.
// docs/mobile/long-running-tasks.md has the states and the id.

import { AppState, Platform } from 'react-native';
import { postingWork } from '../../background-work/shared-work';
import { climberAsked } from '../../video-post/climber-asked';
import { cutGoesOnAway } from '../../video-post/cut-goes-on';
import { cutDone, cutWaitsForApp, isCutting, subscribeCutDone, subscribeCutting } from '../../video-post/cutting';
import { isOnItsWay, type PostingRun } from '../../video-post/posting-now';
import type { PostView } from '../../video-post/post-views';
import { allGoOnAlone } from '../../video-post/post-queue';
import { postsOwner } from '../../video-post/posts-at-work';
import { postingPause } from '../../video-post/posting-pause';
import { postingRun } from '../../video-post/use-posting-now';
import { videoPostActions } from '../../video-post/use-video-posts';
import { postViews, videoPosts } from '../../video-post/video-posts';
import { halts } from '../background/halts';
import { isLongTasksOn } from '../long-tasks-flag';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { canRetry, endedRecord, failedPosts, postingRecord, type PostingPhone, type Told } from './video-post-record';
import { videoWords } from './video-post-words';

const KIND = 'video-post';

export type VideoPostIO = {
  tasks: LongTasks;
  /** Whose videos the engine has. A step apart from the registry's account around a sign-in. */
  owner: () => string | null;
  views: () => readonly PostView[];
  run: PostingRun;
  phone: () => PostingPhone;
  /** Everything else that can change what the row says. */
  subscribe: readonly ((listener: () => void) => () => void)[];
  actions: { tryAgain: (id: string) => unknown; discard: (id: string) => void };
  /** Holds the queue where it is, with everything it has so far, and lets it go on. */
  pause: { start: () => void; lift: () => void };
  now: () => number;
};

const isKeptRunning = () => postingWork.isOnCard() || postingWork.isBeginning();

/** With the `long-tasks` flag off nothing halts and nothing pauses: the row says what it said before there was a policy. */
export const postingPhone = (): PostingPhone => ({
  isKeptRunning: isKeptRunning(),
  cutGoesOn: cutGoesOnAway(),
  cutWaits: cutWaitsForApp(),
  cutDone: cutDone(),
  isIos: Platform.OS === 'ios',
  // Never asked, or told no, is up to the system too.
  halt:
    isLongTasksOn() && AppState.currentState === 'background' && !isKeptRunning() ? (halts.of(KIND) ?? 'system') : null,
  // iOS sends what it has on its own, so a pause there would not be one.
  canPause: Platform.OS === 'android' && isLongTasksOn(),
  isPaused: postingPause.isOn(),
  isMakingCopy: isCutting(),
  goesOnAlone: allGoOnAlone(videoPosts.getState().posts, videoPosts.getState()),
});

const theApp = (): VideoPostIO => ({
  tasks: longTasks,
  owner: postsOwner,
  views: postViews.all,
  run: postingRun,
  phone: postingPhone,
  subscribe: [
    videoPosts.subscribe,
    subscribeCutting,
    subscribeCutDone,
    postingWork.onCardChange,
    halts.subscribe,
    postingPause.subscribe,
  ],
  actions: videoPostActions,
  pause: {
    start: postingPause.start,
    lift: () => {
      postingPause.lift();
      climberAsked();
    },
  },
  now: Date.now,
});

export function connectVideoPosts(io: VideoPostIO = theApp()): () => void {
  const { tasks, run, actions } = io;
  let owner: string | null = null;
  /** The engine's videos of this account were looked at. */
  let isSettled = false;
  /** The row of the run that is on. It keeps its id when the server gives a video a new one. */
  let rowId: string | null = null;
  let told: Told | null = null;
  let wentUp: readonly PostView[] = [];
  /** The videos of each finished row. */
  const finished = new Map<string, readonly string[]>();

  const discardAll = (which: (views: readonly PostView[]) => readonly PostView[]) => () =>
    which(io.views()).forEach(({ id }) => actions.discard(id));
  const stop = discardAll((views) => views.filter(isOnItsWay));
  const clearFailed = discardAll(failedPosts);
  const askBeforeClear = () => videoWords('storage.removeTitle', { count: failedPosts(io.views()).length });
  const retry = () =>
    failedPosts(io.views())
      .filter(canRetry)
      .forEach(({ id }) => actions.tryAgain(id));

  /** A row that failed in an earlier run of the app is still about these videos. */
  const restoredRow = () =>
    tasks.ids().find((id) => {
      const record = tasks.get(id);
      return record?.kind === KIND && record.state.is === 'failed';
    });

  const tellOn = (account: string, views: readonly PostView[]) => {
    const now = run.now();
    const first = views.find(isOnItsWay) ?? failedPosts(views).at(0);
    if (!now || !first) {
      return false;
    }
    rowId ??= (isSettled ? undefined : restoredRow()) ?? `${KIND}:${first.id}`;
    const before = told?.record ?? tasks.get(rowId);
    const row = { id: rowId, owner: account, before, mark: told?.mark, at: io.now() };
    told = postingRecord(now, views, io.phone(), row);
    const { record } = told;
    const { isPaused } = io.phone();
    let does: RowActions = {
      stop,
      ...(isPaused ? { resume: io.pause.lift } : record.canPause && { pause: io.pause.start }),
    };
    if (record.state.is === 'failed') {
      does = { clear: clearFailed, askBeforeClear, ...(record.state.isRetryable && { retry }) };
    }
    tasks.upsert(record, does);
    return true;
  };

  const tellEnd = (id: string) => {
    const before = told?.record;
    if (!before) {
      return;
    }
    if (before.state.is === 'failed' && wentUp.length === 0) {
      // They took the failed ones away, here or in Your videos.
      tasks.remove(id);
      return;
    }
    if (wentUp.length > 0) {
      finished.set(
        id,
        wentUp.map((view) => view.id),
      );
    }
    tasks.upsert(endedRecord(before, wentUp.length, io.now()), { clear: () => tasks.remove(id) });
  };

  const look = () => {
    const account = tasks.owner();
    if (account !== owner) {
      owner = account;
      isSettled = false;
      rowId = null;
      told = null;
      wentUp = [];
      finished.clear();
    }
    if (account === null || io.owner() !== account) {
      return;
    }
    const views = io.views();
    const there = new Set(views.map(({ id }) => id));
    for (const [id, videos] of finished) {
      if (!videos.some((video) => there.has(video))) {
        finished.delete(id);
        tasks.remove(id);
      }
    }
    if (!tellOn(account, views) && rowId !== null) {
      tellEnd(rowId);
      rowId = null;
      told = null;
    }
    wentUp = [];
    if (!isSettled) {
      isSettled = true;
      tasks.dropUnclaimed(KIND, rowId === null ? [] : [rowId]);
    }
  };

  // One look for everything that changes together. A sign-in reads the queue's list and then the jobs', and the run
  // says that it is over after it said that nothing is left.
  let isPlanned = false;
  let isOver = false;
  const plan = () => {
    if (isPlanned) {
      return;
    }
    isPlanned = true;
    queueMicrotask(() => {
      isPlanned = false;
      if (!isOver) {
        look();
      }
    });
  };
  const leave = [
    run.subscribe(plan),
    run.onDone((up) => {
      wentUp = up;
      plan();
    }),
    tasks.subscribeOwner(plan),
    ...io.subscribe.map((subscribe) => subscribe(plan)),
  ];
  plan();
  return () => {
    isOver = true;
    leave.forEach((stopHearing) => stopHearing());
  };
}
