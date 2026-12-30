// The queue as plain data: what can happen to a post, which one may go up now, and what the climber
// is told about it. Nothing here touches the phone, the network or the clock.

import type { NativeSide } from './native-upload';
import {
  ASK_OVER_BYTES,
  canTryAgain,
  isMoving,
  needsNewId,
  type MobileData,
  type PhoneState,
  type PostFailure,
  type VideoPost,
} from './video-post';

/** In the order they go up. */
export type Posts = readonly VideoPost[];

export type PostEvent =
  | { type: 'copied'; id: string }
  /** About to ask the server. Saved before the request, because only the answer can get lost. */
  | { type: 'asking'; id: string }
  | { type: 'handed-over'; id: string }
  /** `landed` is what the server has. `percent` also counts what is still in the air. */
  | { type: 'progress'; id: string; percent: number; landed: number }
  | { type: 'all-parts-there'; id: string }
  /** The server says parts are missing after all. */
  | { type: 'parts-missing'; id: string; landed: number }
  | { type: 'live'; id: string }
  | { type: 'failed'; id: string; reason: PostFailure }
  /** Its attempt knows of it now. */
  | { type: 'linked'; id: string }
  | { type: 'chose-data'; id: string; mobileData: MobileData }
  /** `newId` is used when the server is done with the old one. */
  | { type: 'try-again'; id: string; newId: string }
  /** The server gave up on parts that came in too slowly. The video goes up again without being asked. */
  | { type: 'start-over'; id: string; newId: string }
  | { type: 'discarded'; id: string }
  /** Nothing is left to do or to show. */
  | { type: 'forgotten'; id: string };

const isMobileDataAnswerNeeded = (post: VideoPost, { metered }: PhoneState) =>
  metered && post.mobileData === 'unasked' && bytesLeft(post) > ASK_OVER_BYTES;

/** Unknown counts as nothing: asking the server is free, and its answer settles it before a byte goes out. */
const bytesLeft = ({ bytes, landed }: VideoPost) => (landed === null ? 0 : bytes - landed);

/** One post after an event, or null when it leaves the queue. The same post when the event changes nothing. */
function step(post: VideoPost, event: PostEvent): VideoPost | null {
  const { kind } = post.stage;
  if (kind === 'stopping') {
    // The climber took it back. Whatever still arrives about it no longer counts.
    return event.type === 'forgotten' ? null : post;
  }
  switch (event.type) {
    case 'copied':
      return kind === 'copying' ? { ...post, stage: { kind: 'uploading' } } : post;
    case 'asking':
      return post.asked ? post : { ...post, asked: true };
    case 'handed-over':
      return post.handedOver ? post : { ...post, handedOver: true };
    case 'progress': {
      const percent = Math.max(Math.min(Math.floor(event.percent), 99), post.percent);
      const { landed } = event;
      const isNews = percent !== post.percent || landed !== post.landed;
      return kind === 'uploading' && isNews ? { ...post, percent, landed } : post;
    }
    case 'all-parts-there':
      return kind === 'uploading' ? { ...post, stage: { kind: 'processing' }, percent: 99, handedOver: false } : post;
    case 'parts-missing':
      return kind === 'processing' ? { ...post, stage: { kind: 'uploading' }, landed: event.landed } : post;
    case 'live':
      return kind === 'uploading' || kind === 'processing' ? { ...post, stage: { kind: 'live' } } : post;
    case 'failed':
      return kind === 'live' || kind === 'failed'
        ? post
        : { ...post, stage: { kind: 'failed', reason: event.reason }, handedOver: false };
    case 'linked':
      return post.attempt ? { ...post, attempt: undefined } : post;
    case 'chose-data':
      return post.mobileData === event.mobileData ? post : { ...post, mobileData: event.mobileData };
    case 'try-again':
      return post.stage.kind === 'failed' && canTryAgain(post.stage.reason) && !needsNewId(post.stage.reason)
        ? { ...post, stage: { kind: 'uploading' } }
        : post;
    case 'discarded':
      // A post the server may know has to be deleted there too, or parts iOS is still sending could
      // finish it and put it on the climb. A live one is not taken down: that is Delete, on the climb.
      return post.asked && kind !== 'live' ? { ...post, stage: { kind: 'stopping' }, handedOver: false } : null;
    case 'start-over':
      return post;
    case 'forgotten':
      return null;
  }
}

/** The same video under a new id. The old one stays behind until the server has deleted it. */
const startOver = (post: VideoPost, newId: string, startedOver: boolean): VideoPost[] => [
  { ...post, stage: { kind: 'stopping' } },
  {
    ...post,
    id: newId,
    stage: { kind: 'uploading' },
    percent: 0,
    landed: 0,
    asked: false,
    handedOver: false,
    startedOver,
    earlierIds: [...post.earlierIds, post.id],
  },
];

/** Whether this event puts the video under a new id. By itself that happens once, or it could go on for ever. */
const isNewStart = ({ stage, startedOver }: VideoPost, event: PostEvent) =>
  event.type === 'start-over'
    ? stage.kind === 'processing' && !startedOver
    : event.type === 'try-again' && stage.kind === 'failed' && needsNewId(stage.reason);

/** The same list when nothing changed, so nothing is saved or drawn for it. */
export function stepPosts(posts: Posts, event: PostEvent): Posts {
  const post = posts.find(({ id }) => id === event.id);
  if (!post) {
    return posts;
  }
  if ('newId' in event && isNewStart(post, event)) {
    return posts.flatMap((each) =>
      each === post ? startOver(post, event.newId, event.type === 'start-over') : [each],
    );
  }
  const after = step(post, event);
  return after === post ? posts : posts.flatMap((each) => (each === post ? (after ?? []) : [each]));
}

/**
 * What is left of the queue when its account leaves this phone: the deletes the server still has to
 * hear about. One with every part there needs no phone any more, so that one still goes live.
 */
export function takeBackAll(posts: Posts): Posts {
  const unfinished = posts.filter(({ stage }) => stage.kind !== 'processing' && stage.kind !== 'live');
  return unfinished.flatMap((post) => step(post, { type: 'discarded', id: post.id }) ?? []);
}

/** The videos a sign-out would stop: on their way, or failed with a good chance the next time. */
export const leftToSend = (posts: Posts) =>
  posts.filter((post) => isMoving(post) || (post.stage.kind === 'failed' && canTryAgain(post.stage.reason)));

/** Failures that say nothing about the video. The next start of the app tries these again by itself. */
const PASSING: readonly PostFailure[] = ['kept-dropping', 'phone-full', 'unavailable', 'rules'];

/** The saved posts when the app starts again. Anything that only waited for another go gets one. */
export function wakePosts(posts: Posts, isWhole: (post: VideoPost) => boolean): Posts {
  return posts.flatMap((post): VideoPost[] => {
    const { stage } = post;
    if (stage.kind === 'live') {
      return [];
    }
    if (stage.kind === 'copying') {
      // Closed during the copy. The picker's file may be gone by now, so there is nothing to copy again.
      return [{ ...post, stage: isWhole(post) ? { kind: 'uploading' } : { kind: 'failed', reason: 'file-gone' } }];
    }
    if (stage.kind === 'failed' && PASSING.includes(stage.reason)) {
      return [{ ...post, stage: { kind: 'uploading' } }];
    }
    return [post.handedOver ? { ...post, landed: null } : post];
  });
}

/** What keeps a post from going up now. */
export type Hold = 'signal' | 'mobile-data-question' | 'wifi' | 'away';

/**
 * Whether the phone may finish this one without the app. The native uploader waits for Wi-Fi by itself. What JavaScript
 * hands to iOS goes over mobile data too, so not after "Wait for Wi-Fi".
 */
export const goesOnAlone = ({ mobileData, isSentNatively }: VideoPost, systemCarriesOn: boolean) =>
  isSentNatively || (systemCarriesOn && mobileData !== 'wait');

/**
 * What keeps a post from starting. The native uploader keeps to the network it is given, also with the app closed. So
 * one that may only use Wi-Fi goes there at once and waits there (`networkFor`), and only the signal holds it up.
 */
const holdToStart = (post: VideoPost, phone: PhoneState, systemCarriesOn: boolean): Hold | null => {
  if (!post.isSentNatively) {
    return holdOn(post, phone, systemCarriesOn);
  }
  return phone.online ? null : 'signal';
};

/** What an upload under way was started with. When this changes, it has to start again. */
export const wayUp = (post: VideoPost, systemCarriesOn: boolean) =>
  post.isSentNatively ? `native, ${post.mobileData}` : goesOnAlone(post, systemCarriesOn);

/**
 * The app runs, on screen or kept running by the system in the background. Either way it can send the parts itself
 * and ask the server how a video is doing. Only `front` means that somebody can answer a question: so the question
 * about mobile data still waits for the screen (`mustStop`), and so does clearing the waits when the climber is back.
 */
export const isRunningNow = ({ front, keptRunning }: Pick<PhoneState, 'front' | 'keptRunning'>) => front || keptRunning;

export function holdOn(post: VideoPost, phone: PhoneState, systemCarriesOn: boolean): Hold | null {
  if (!phone.online) {
    return 'signal';
  }
  if (phone.metered && post.mobileData === 'wait') {
    return 'wifi';
  }
  if (isMobileDataAnswerNeeded(post, phone)) {
    return 'mobile-data-question';
  }
  return isRunningNow(phone) || goesOnAlone(post, systemCarriesOn) ? null : 'away';
}

/**
 * What an upload under way waits for before it writes or hands over another part. The same as `holdOn`, except with no
 * network: the next one may well be mobile data, and a part iOS has by then goes out over it. So a video that would
 * wait there for Wi-Fi or for the climber's answer waits now too. The parts iOS has already go on.
 */
export function holdForNextPart(post: VideoPost, phone: PhoneState, systemCarriesOn: boolean): Hold | null {
  const hold = holdToStart(post, phone, systemCarriesOn);
  if (hold !== 'signal' || post.isSentNatively) {
    return hold;
  }
  const onMobileData = holdOn(post, { ...phone, online: true, metered: true }, systemCarriesOn);
  return onMobileData === 'wifi' || onMobileData === 'mobile-data-question' ? onMobileData : hold;
}

/**
 * Whether an upload that is under way has to stop. Parts that iOS already has are left alone when
 * the signal drops, because it sends them again by itself, and when the question about mobile data
 * comes up with nobody looking at the screen to answer it. An app that is only kept running has
 * nobody looking at it either, so that is `front` and not `isRunningNow`.
 */
export function mustStop(post: VideoPost, phone: PhoneState, systemCarriesOn: boolean): boolean {
  const hold = holdToStart(post, phone, systemCarriesOn);
  if (hold === null || !goesOnAlone(post, systemCarriesOn)) {
    return hold !== null;
  }
  return hold !== 'signal' && phone.front;
}

const NOBODY: NativeSide = new Map();

/** The server takes one video per climb, and still has the one that the climber took back. */
const isBehindDelete = ({ climb }: VideoPost, posts: Posts) =>
  posts.some(
    ({ stage, climb: other }) =>
      stage.kind === 'stopping' && other.uuid === climb.uuid && other.boardName === climb.boardName,
  );

/**
 * The post that may upload now: the first one, so videos appear on a climb in the order they were
 * posted. One that waits for an answer or for Wi-Fi lets the next one pass: that wait can take days.
 * So does one whose climb still has to lose another video first, and one that the native side has already.
 */
export function nextUp(
  posts: Posts,
  phone: PhoneState,
  systemCarriesOn: boolean,
  withNative: NativeSide = NOBODY,
): VideoPost | null {
  for (const post of posts.filter(
    (each) => isMoving(each) && !withNative.has(each.id) && !isBehindDelete(each, posts),
  )) {
    const hold = holdToStart(post, phone, systemCarriesOn);
    if (hold !== 'wifi' && hold !== 'mobile-data-question') {
      return hold === null && post.stage.kind === 'uploading' ? post : null;
    }
  }
  return null;
}

/** What the climber is told about a post. */
export type PostStatus =
  /** Being cropped or made smaller on this phone, or waiting for its turn at that. */
  | { kind: 'preparing' }
  /** Behind another video, or still being copied into the app. */
  | { kind: 'queued' }
  | { kind: 'waiting-for-signal' }
  /** Ask: use mobile data, or wait for Wi-Fi? Nothing is sent before the answer. */
  | { kind: 'mobile-data-question' }
  | { kind: 'waiting-for-wifi' }
  | {
      kind: 'uploading';
      /** The phone finishes this alone. While false, leaving the app pauses it. */
      safeToLeave: boolean;
      /** It stood still while the app was away, and carries on now. */
      pausedWhileAway: boolean;
    }
  /** Stands still, and carries on by itself: when the app is back on screen, or at the next try. */
  | { kind: 'paused' }
  | { kind: 'almost-live' }
  | { kind: 'live' }
  | { kind: 'failed'; reason: PostFailure; canTryAgain: boolean }
  /** It never got into the queue. Why depends on the climb, the log and the video, so it comes in words. */
  | { kind: 'failed'; reason: 'not-queued'; words: string; canTryAgain: boolean };

/** What the engine knows about the one post it is sending, and nobody needs to remember. */
export type Sending = { id: string | null; allHandedOver: boolean };
export type PostSituation = {
  phone: PhoneState;
  systemCarriesOn: boolean;
  sending: Sending;
  /** Handed over to the native uploader, which sends them next to each other. */
  withNative: NativeSide;
  /** Posts whose last tries broke off, waiting for the next. */
  waitingToRetry: ReadonlySet<string>;
  pausedWhileAway: ReadonlySet<string>;
};

/** Null for a post the climber took back: to them it is already gone. */
export function statusOf(post: VideoPost, posts: Posts, situation: PostSituation): PostStatus | null {
  const { phone, systemCarriesOn, sending, withNative } = situation;
  const native = withNative.get(post.id);
  switch (post.stage.kind) {
    case 'stopping':
      return null;
    case 'processing':
      return { kind: 'almost-live' };
    case 'live':
      return { kind: 'live' };
    case 'failed':
      return { kind: 'failed', reason: post.stage.reason, canTryAgain: canTryAgain(post.stage.reason) };
    case 'copying':
      return { kind: 'queued' };
    case 'uploading':
      break;
  }
  switch (holdOn(post, phone, systemCarriesOn)) {
    case 'signal':
      return { kind: 'waiting-for-signal' };
    case 'wifi':
      return { kind: 'waiting-for-wifi' };
    case 'mobile-data-question':
      return { kind: 'mobile-data-question' };
    case 'away':
      return { kind: 'paused' };
    case null:
      break;
  }
  if (native?.waitsFor) {
    return { kind: native.waitsFor === 'wifi' ? 'waiting-for-wifi' : 'queued' };
  }
  if (!native && sending.id !== post.id) {
    if (sending.id !== null || nextUp(posts, phone, systemCarriesOn, withNative)?.id !== post.id) {
      return { kind: 'queued' };
    }
    if (situation.waitingToRetry.has(post.id)) {
      return { kind: 'paused' };
    }
  }
  return {
    kind: 'uploading',
    // Kept running, the app sends it itself in the background.
    safeToLeave: native
      ? native.goesOnAlone || phone.keptRunning
      : sending.id === post.id && (sending.allHandedOver || phone.keptRunning),
    pausedWhileAway: situation.pausedWhileAway.has(post.id),
  };
}

/**
 * Goes up without the app: the native side has it and may go on alone, or the server has all of it. Not when Stop was
 * pressed or the job is gone, and not before it is handed over.
 */
export const goesUpWithoutApp = ({ id, isSentNatively, stage }: VideoPost, withNative: NativeSide): boolean =>
  isSentNatively && (stage.kind === 'processing' || withNative.get(id)?.goesOnAlone === true);

/** Everything on its way does. */
export function allGoOnAlone(posts: Posts, { withNative }: Pick<PostSituation, 'withNative'>): boolean {
  const onTheirWay = posts.filter((post) => isMoving(post) || post.stage.kind === 'processing');
  return onTheirWay.length > 0 && onTheirWay.every((post) => goesUpWithoutApp(post, withNative));
}
