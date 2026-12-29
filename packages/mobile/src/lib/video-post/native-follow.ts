// The videos that the native uploader has (`native-upload.ts`). Once one is handed over, nothing of it is left to do
// here, so it takes no turn in the queue: the next one can be handed over right away, and three imports all go up
// with the app closed. This only looks at what the native ledger says about each, and tells the queue how it ended.

import {
  networkFor,
  type NativeSide,
  type NativeTrouble,
  type NativeUpload,
  type NativeUploads,
} from './native-upload';
import type { PostEvent, Posts } from './post-queue';
import { RETRY_AFTER } from './retry-policy';
import { uploadingIds } from './saved-posts';
import type { UploadOutcome, WithNative } from './upload-ticket';
import type { PhoneState, PostFailure, VideoPost } from './video-post';

const FAILS_AS: Partial<Record<NativeTrouble, PostFailure>> = { 'phone-full': 'phone-full', 'file-gone': 'file-gone' };

/** Without a path or a link: this can end up in an error report. */
const stopped = (why: string) => new Error(`The native upload stopped (${why})`);

/** How it went, or null while it goes on. */
function verdictOn(upload: NativeUpload | null, { missing, there }: WithNative, isTooOften: boolean) {
  if (upload === null) {
    return { kind: 'dropped', error: stopped('no ledger'), partsThere: there.parts } satisfies UploadOutcome;
  }
  const landed = new Set(upload.landed);
  const partsThere = there.parts + missing.filter(({ number }) => landed.has(number)).length;
  if (missing.every(({ number }) => landed.has(number))) {
    return { kind: 'all-parts-there' } satisfies UploadOutcome;
  }
  if (upload.trouble) {
    const reason = FAILS_AS[upload.trouble];
    return reason
      ? ({ kind: 'failed', reason } satisfies UploadOutcome)
      : ({ kind: 'dropped', error: stopped(upload.trouble), partsThere } satisfies UploadOutcome);
  }
  return isTooOften && upload.failedTries >= RETRY_AFTER.length
    ? ({ kind: 'failed', reason: 'kept-dropping' } satisfies UploadOutcome)
    : null;
}

export type NativeFollowerIO = {
  native: NativeUploads | undefined;
  find: (id: string) => VideoPost | undefined;
  tell: (event: PostEvent) => void;
  show: (change: { withNative: NativeSide }) => void;
  /** The app runs with a signal, so tries that break off say something about this video. */
  isWatched: () => boolean;
  /** It is the queue's again. */
  onSettled: (id: string, outcome: UploadOutcome) => void;
};

export type NativeFollower = ReturnType<typeof followNative>;

export function followNative({ native, find, tell, show, isWatched, onSettled }: NativeFollowerIO) {
  const followed = new Map<string, WithNative>();
  let side: NativeSide = new Map();
  let leave: (() => void) | null = null;

  const say = (next: NativeSide) => {
    side = next;
    if (next.size === 0) {
      leave?.();
      leave = null;
    }
    show({ withNative: next });
  };
  const letGo = (ids: readonly string[]) => {
    const gone = new Set(ids.filter((id) => followed.delete(id)));
    if (gone.size > 0) {
      say(new Map([...side].filter(([id]) => !gone.has(id))));
    }
  };

  /** `isNews`: the native side said so. Coming back to the app is no reason to give up on a video. */
  const look = (id: string, isNews: boolean) => {
    const handed = followed.get(id);
    const post = find(id);
    if (!native || !handed || !post) {
      return;
    }
    const upload = native.read(post);
    if (upload) {
      const landed = new Set(upload.landed);
      const bytes = handed.missing.reduce(
        (sum, { number, length }) => sum + (landed.has(number) ? length : 0),
        handed.there.bytes,
      );
      const { goesOnAlone, waitsFor } = upload;
      const before = side.get(id);
      if (before?.goesOnAlone !== goesOnAlone || before.waitsFor !== waitsFor) {
        say(new Map([...side, [id, { goesOnAlone, waitsFor }]]));
      }
      tell({ type: 'progress', id, percent: ((bytes + upload.inTheAir) / post.bytes) * 100, landed: bytes });
    }
    const verdict = verdictOn(upload, handed, isNews && isWatched());
    if (verdict) {
      letGo([id]);
      onSettled(id, verdict);
    }
  };

  return {
    follow(id: string, handed: WithNative) {
      followed.set(id, handed);
      leave ??= native?.onChange((postId) => look(postId, true)) ?? null;
      say(new Map([...side, [id, { goesOnAlone: false, waitsFor: null }]]));
      look(id, false);
    },
    /**
     * The network or the climber's answer changed. The native side keeps to the network it was given, so one that
     * should use another is handed over again. One that may not use mobile data any more stops first: the server may
     * not answer now, and until it does nothing may go out over the old choice.
     */
    check({ metered }: PhoneState) {
      for (const id of followed.keys()) {
        look(id, false);
        const post = find(id);
        const has = post && followed.has(id) ? native?.read(post)?.network : undefined;
        if (!post || !has) {
          continue;
        }
        const wanted = networkFor(post, post.bytes - (post.landed ?? 0));
        if (wanted === 'unmetered' && has === 'any') {
          native?.cancel(id);
          letGo([id]);
        } else if (wanted === 'any' && has === 'unmetered' && (metered || post.mobileData === 'allowed')) {
          letGo([id]);
        }
      }
    },
    /** Stops what is not in this list, such as one that was taken back. Asks the phone nothing when none went this way. */
    keepTo(posts: Posts) {
      const uploading = uploadingIds(posts);
      letGo([...followed.keys()].filter((id) => !uploading.has(id)));
      if (native && (native.isOn() || posts.some(({ isSentNatively }) => isSentNatively))) {
        native.sweep((id) => uploading.has(id));
      }
    },
    /** Another account, or none. */
    clear() {
      followed.clear();
      say(new Map());
    },
    /** A build without the native side can still finish what one that had it began. */
    ours: (posts: Posts): Posts =>
      native?.isThere()
        ? posts
        : posts.map((post) => (post.isSentNatively ? { ...post, isSentNatively: false } : post)),
  };
}
