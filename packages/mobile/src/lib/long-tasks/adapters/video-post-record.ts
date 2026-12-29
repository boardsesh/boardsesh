import {
  haltedState,
  type HaltReason,
  type Progress,
  type TaskRecord,
  type TaskState,
  type Tier,
} from '@boardsesh/long-tasks';
import { isStill } from '../../video-post/background-card';
import type { PostView } from '../../video-post/post-views';
import { hasFailed, isOnItsWay, type PostingNow } from '../../video-post/posting-now';
import { taskTimes } from './task-times';
import { failedWords, videoWords } from './video-post-words';

/** What the phone says next to the videos themselves. */
export type PostingPhone = {
  /** The system keeps the app running for posting, or was asked to a moment ago. Not whether it could. */
  isKeptRunning: boolean;
  /** Making a copy goes on with the app away. */
  cutGoesOn: boolean;
  /** A copy died with the app away and waits for the climber. */
  cutWaits: boolean;
  /** How far the copy is that is made now. */
  cutDone: number;
  isIos: boolean;
  /** With the app away and not kept running: why that is. Null whenever the app runs. */
  halt: HaltReason | null;
  /** The climber can pause posting, and did (`posting-pause.ts`). */
  canPause: boolean;
  isPaused: boolean;
  /** A copy is made now, also after a pause: that one is finished. */
  isMakingCopy: boolean;
  /** The native uploader or the server has all of it, so nothing on its way needs the app (`allGoOnAlone`). */
  goesOnAlone: boolean;
};

type Failed = PostView & { status: Extract<PostView['status'], { kind: 'failed' }> };
export const failedPosts = (views: readonly PostView[]): Failed[] =>
  views.filter((view): view is Failed => view.status.kind === 'failed' && hasFailed(view));

/** One that waits for a yes to the rules goes on by itself after it. Trying again would only ask again. */
export const canRetry = ({ status }: Failed): boolean => status.canTryAgain && status.reason !== 'rules';

/** The queue stands still, and not between two tries: something would go up if the app ran. */
const isHeldUp = (views: readonly PostView[]) =>
  views.some(({ status }) => status.kind === 'paused') &&
  !views.some(({ status }) => status.kind === 'uploading' || status.kind === 'preparing');

/** A pause holds only what the app sends itself. */
const isAllAlone = ({ preparing }: PostingNow, { goesOnAlone }: PostingPhone) => preparing === 0 && goesOnAlone;

function stateOf(now: PostingNow, views: readonly PostView[], phone: PostingPhone): TaskState {
  if (phone.isPaused && !isAllAlone(now, phone) && now.line !== 'asks' && now.line !== 'failed') {
    return now.line === 'getting' && phone.isMakingCopy ? { is: 'running' } : { is: 'paused', by: 'user' };
  }
  switch (now.line) {
    case 'asks':
      return { is: 'waiting', reason: 'climber-answer' };
    case 'wifi':
      return { is: 'waiting', reason: 'wifi' };
    case 'signal':
      return { is: 'waiting', reason: 'signal' };
    case 'failed': {
      const failed = failedPosts(views);
      return {
        is: 'failed',
        reason: failedWords(failed.map(({ status }) => status)),
        isRetryable: failed.some(canRetry),
      };
    }
    case 'getting':
      return isStill(now, phone.cutWaits) ? haltedState(phone.halt ?? 'system') : { is: 'running' };
    case 'posting':
      return phone.halt !== null && isHeldUp(views) ? haltedState(phone.halt) : { is: 'running' };
  }
}

/** Videos that are up, with the part of the others that is up. Never a whole one more before it is there. */
function progressOf({ total, onTheirWay, percent }: PostingNow, views: readonly PostView[]): Progress {
  if (percent === null) {
    return { type: 'unknown' };
  }
  const inTheAir = views.filter(isOnItsWay).reduce((sum, view) => sum + view.percent / 100, 0);
  return total === 1
    ? { type: 'fraction', fraction: inTheAir }
    : { type: 'units', done: total - onTheirWay + Math.min(0.99, inTheAir), total, unit: 'videos' };
}

function tierOf(now: PostingNow, phone: PostingPhone): Tier {
  if (isAllAlone(now, phone)) {
    return { is: 'keeps-going', via: 'system-transfer' };
  }
  return phone.isKeptRunning && (now.preparing === 0 || phone.cutGoesOn)
    ? { is: 'keeps-going', via: phone.isIos ? 'system-card' : 'system-transfer' }
    : { is: 'needs-app-open' };
}

const title = (count: number) => videoWords('postingNow.title', { count });

/** What was told last, with how far everything was then: the registry's own row leaves out what is too small to see. */
export type Told = { record: TaskRecord; mark: string };
type Row = { id: string; owner: TaskRecord['owner']; before: TaskRecord | undefined; mark?: string; at: number };

/** Everything they are posting as one task. */
export function postingRecord(now: PostingNow, views: readonly PostView[], phone: PostingPhone, row: Row): Told {
  const { id, owner, before, at } = row;
  const state = stateOf(now, views, phone);
  const progress = progressOf(now, views);
  const mark = JSON.stringify([state, progress, phone.cutDone]);
  const isOn = now.onTheirWay > 0;
  const someFailed = isOn && now.failed > 0 ? videoWords('postingNow.failed', { count: now.failed }) : undefined;
  const subtitle = someFailed ?? (now.line === 'getting' ? videoWords('sent.preparingAway') : undefined);
  const record: TaskRecord = {
    id,
    kind: 'video-post',
    owner,
    title: title(isOn ? now.total : now.failed),
    ...(subtitle && { subtitle }),
    progress,
    state,
    tier: tierOf(now, phone),
    origin: 'user',
    canStop: isOn,
    // Wait for Wi-Fi is an answer about data, not a pause: on Wi-Fi it goes up at once.
    canPause: isOn && phone.canPause && !isAllAlone(now, phone),
    // As in Your videos, which asks before it stops one.
    confirmStop: isOn,
    home: { path: '/my-attempts' },
    // The app already says it when the last one is up or one failed (`notifications/posted-video-notice.ts`).
    notifyOnDone: 'never',
    ...taskTimes(before, state, at, mark !== row.mark),
  };
  return { record, mark };
}

/** The same task once nothing is left of it: `up` went live, or with none of them they were all stopped. */
export function endedRecord(before: TaskRecord, up: number, at: number): TaskRecord {
  const { subtitle: _subtitle, ...rest } = before;
  const isDone = up > 0;
  const state: TaskState = isDone
    ? { is: 'done', result: videoWords('postingNow.toast', { count: up }) }
    : { is: 'stopped' };
  const whole: Progress =
    up === 1 ? { type: 'fraction', fraction: 1 } : { type: 'units', done: up, total: up, unit: 'videos' };
  return {
    ...rest,
    ...(isDone && { title: title(up), progress: whole }),
    state,
    canStop: false,
    canPause: false,
    confirmStop: false,
    ...taskTimes(before, state, at),
  };
}
