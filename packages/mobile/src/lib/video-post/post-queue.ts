// The queue as plain data: what can happen to a post, which one may go up now, and what the climber
// is told about it. Nothing here touches the phone, the network or the clock.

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
  | { type: 'progress'; id: string; percent: number }
  | { type: 'all-parts-there'; id: string }
  /** The server says parts are missing after all. */
  | { type: 'parts-missing'; id: string }
  | { type: 'live'; id: string }
  | { type: 'failed'; id: string; reason: PostFailure }
  | { type: 'chose-data'; id: string; mobileData: MobileData }
  /** `newId` is used when the server is done with the old one. */
  | { type: 'try-again'; id: string; newId: string }
  | { type: 'discarded'; id: string }
  /** Nothing is left to do or to show. */
  | { type: 'forgotten'; id: string };

const isMobileDataAnswerNeeded = (post: VideoPost, { metered }: PhoneState) =>
  metered && post.mobileData === 'unasked' && bytesLeft(post) > ASK_OVER_BYTES;

const bytesLeft = ({ bytes, percent }: VideoPost) => bytes * (1 - percent / 100);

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
      const percent = Math.min(Math.floor(event.percent), 99);
      return kind === 'uploading' && percent > post.percent ? { ...post, percent } : post;
    }
    case 'all-parts-there':
      return kind === 'uploading' ? { ...post, stage: { kind: 'processing' }, percent: 99, handedOver: false } : post;
    case 'parts-missing':
      return kind === 'processing' ? { ...post, stage: { kind: 'uploading' } } : post;
    case 'live':
      return kind === 'uploading' || kind === 'processing' ? { ...post, stage: { kind: 'live' } } : post;
    case 'failed':
      return kind === 'live' || kind === 'failed'
        ? post
        : { ...post, stage: { kind: 'failed', reason: event.reason }, handedOver: false };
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
    case 'forgotten':
      return null;
  }
}

/** The same video under a new id. The old one stays behind until the server has deleted it. */
const startOver = (post: VideoPost, newId: string): VideoPost[] => [
  { ...post, stage: { kind: 'stopping' } },
  { ...post, id: newId, stage: { kind: 'uploading' }, percent: 0, asked: false, handedOver: false },
];

/** The same list when nothing changed, so nothing is saved or drawn for it. */
export function stepPosts(posts: Posts, event: PostEvent): Posts {
  const post = posts.find(({ id }) => id === event.id);
  if (!post) {
    return posts;
  }
  if (event.type === 'try-again' && post.stage.kind === 'failed' && needsNewId(post.stage.reason)) {
    return posts.flatMap((each) => (each === post ? startOver(post, event.newId) : [each]));
  }
  const after = step(post, event);
  return after === post ? posts : posts.flatMap((each) => (each === post ? (after ?? []) : [each]));
}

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
    const wasWaiting = stage.kind === 'failed' && (stage.reason === 'kept-dropping' || stage.reason === 'phone-full');
    return [wasWaiting ? { ...post, stage: { kind: 'uploading' } } : post];
  });
}

/** What keeps a post from going up now. */
export type Hold = 'signal' | 'mobile-data-question' | 'wifi' | 'away';

/** Whether iOS may finish this one alone. It would do that over mobile data too, so not after "Wait for Wi-Fi". */
export const goesOnAlone = ({ mobileData }: VideoPost, systemCarriesOn: boolean) =>
  systemCarriesOn && mobileData !== 'wait';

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
  return phone.front || goesOnAlone(post, systemCarriesOn) ? null : 'away';
}

/**
 * Whether an upload that is under way has to stop. Parts that iOS already has are left alone when
 * the signal drops, because it sends them again by itself, and when the question about mobile data
 * comes up with nobody looking at the screen to answer it.
 */
export function mustStop(post: VideoPost, phone: PhoneState, systemCarriesOn: boolean): boolean {
  const hold = holdOn(post, phone, systemCarriesOn);
  if (hold === null || !goesOnAlone(post, systemCarriesOn)) {
    return hold !== null;
  }
  return hold !== 'signal' && phone.front;
}

/**
 * The post that may upload now: the first one, so videos appear on a climb in the order they were
 * posted. One that waits for an answer or for Wi-Fi lets the next one pass: that wait can take days.
 */
export function nextUp(posts: Posts, phone: PhoneState, systemCarriesOn: boolean): VideoPost | null {
  for (const post of posts.filter(isMoving)) {
    const hold = holdOn(post, phone, systemCarriesOn);
    if (hold !== 'wifi' && hold !== 'mobile-data-question') {
      return hold === null && post.stage.kind === 'uploading' ? post : null;
    }
  }
  return null;
}

/** What the climber is told about a post. */
export type PostStatus =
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
  | { kind: 'failed'; reason: PostFailure; canTryAgain: boolean };

/** What the engine knows about the one post it is sending, and nobody needs to remember. */
export type Sending = { id: string | null; allHandedOver: boolean };
export type PostSituation = {
  phone: PhoneState;
  systemCarriesOn: boolean;
  sending: Sending;
  /** Posts whose last tries broke off, waiting for the next. */
  waitingToRetry: ReadonlySet<string>;
  pausedWhileAway: ReadonlySet<string>;
};

/** Null for a post the climber took back: to them it is already gone. */
export function statusOf(post: VideoPost, posts: Posts, situation: PostSituation): PostStatus | null {
  const { phone, systemCarriesOn, sending } = situation;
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
  if (sending.id !== post.id) {
    if (sending.id !== null || nextUp(posts, phone, systemCarriesOn)?.id !== post.id) {
      return { kind: 'queued' };
    }
    if (situation.waitingToRetry.has(post.id)) {
      return { kind: 'paused' };
    }
  }
  return {
    kind: 'uploading',
    safeToLeave: sending.id === post.id && sending.allHandedOver,
    pausedWhileAway: situation.pausedWhileAway.has(post.id),
  };
}
