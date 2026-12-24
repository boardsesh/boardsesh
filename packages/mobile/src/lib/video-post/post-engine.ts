// Sends one account's videos, one at a time, whatever the phone does in the meantime. The rules are
// in post-queue.ts and one go at an upload is in post-upload.ts. This part keeps the list on the
// phone, picks what to do next, waits, and tries again.

import { parseVideoPosts } from './parse-video-post';
import { checkPost } from './post-check';
import { PostNotQueued, type PostEngine, type PostEngineIO, type PostsState, type Trouble } from './post-engine-io';
import { goesOnAlone, holdOn, mustStop, nextUp, stepPosts, wakePosts, type PostEvent, type Posts } from './post-queue';
import { uploadPost, type UploadOutcome } from './post-upload';
import { MAX_BYTES, type PhoneState, type PostStage, type VideoPost } from './video-post';

const SECOND = 1_000;
/** After this many goes in a row without a single part landing, the climber is told. */
const RETRY_AFTER = [1, 3, 8, 20, 45, 60].map((seconds) => seconds * SECOND);
/** A shorter pause than this is over before the climber has read about it. */
const WORTH_SAYING = 3 * SECOND;
const FIRST_CHECK_AFTER = 4 * SECOND;
const SLOWEST_CHECK = 300 * SECOND;
const NOT_OWNER_YET = 30 * SECOND;
/** A live video stays this long, so its screen can say so and the file can still go to Instagram. */
const LIVE_STAYS = 600 * SECOND;
/** Missing from the climb this many times in a row means it was deleted somewhere else. */
const MISSES_BEFORE_GONE = 3;

/** Shown until the phone has said otherwise. Nothing starts before it has. */
const ASSUMED: PhoneState = { online: true, metered: false, front: true };
const NOTHING_SENDING = { id: null, allHandedOver: false };

/** How long a post rests in a stage before the engine looks at it. The other stages don't wait. */
const restIn: Partial<Record<PostStage['kind'], number>> = { processing: FIRST_CHECK_AFTER, live: LIVE_STAYS };

type Wait = { until: number; pause: number; count: number; misses: number };

class NotSignedInYet extends Error {}

const wantedFiles = (posts: Posts) =>
  new Set(posts.flatMap(({ stage, file }) => (stage.kind === 'stopping' ? [] : [file])));
const uploadingIds = (posts: Posts) =>
  new Set(posts.flatMap(({ stage, id }) => (stage.kind === 'uploading' ? [id] : [])));
const lostSome = (before: ReadonlySet<string>, after: ReadonlySet<string>) =>
  [...before].some((each) => !after.has(each));

/**
 * The engine at work. Two of them would send the same video twice and write over each other's list,
 * so one that starts makes the other stop. A development reload can leave an old one behind.
 */
let atWork: { owner: string; setOwner: (owner: string | null) => void } | null = null;

/** Stops whatever is on its way, runs `change`, and has the engine read its list again. */
export function whilePostsRest(change: () => void): void {
  const resting = atWork;
  resting?.setOwner(null);
  change();
  resting?.setOwner(resting.owner);
}

export function createPostEngine(io: PostEngineIO): PostEngine {
  const { systemCarriesOn } = io;
  const listeners = new Set<() => void>();
  let owner: string | null = null;
  let phone: PhoneState | null = null;
  let unwatchPhone: (() => void) | null = null;
  let timer: unknown = null;
  let state: PostsState = {
    posts: [],
    phone: ASSUMED,
    systemCarriesOn,
    sending: NOTHING_SENDING,
    waitingToRetry: new Set(),
    pausedWhileAway: new Set(),
  };
  // Each stays taken until its promise settles, also after a stop. That is what makes it one at a time.
  let upload: { id: string; alone: boolean; stop: AbortController } | null = null;
  let errand: string | null = null;
  const waits = new Map<string, Wait>();
  /** How many parts had landed at the last look, by post. */
  const partsThere = new Map<string, number>();
  /** Posts whose parts the system got in an earlier start of the app. */
  const leftWithSystem = new Set<string>();

  const show = (change: Partial<PostsState>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const find = (id: string) => state.posts.find((post) => post.id === id);
  const isWhole = (post: VideoPost) => io.files.keptSize(post.owner, post.file) === post.bytes;
  const isWaiting = ({ id }: VideoPost) => (waits.get(id)?.until ?? 0) > io.now();
  const waitFor = (id: string, pause: number, count = 0, misses = 0) =>
    waits.set(id, { until: io.now() + pause, pause, count, misses });

  const setPosts = (posts: Posts) => {
    const before = state.posts;
    if (posts === before || owner === null) {
      return;
    }
    for (const post of before) {
      const kind = posts.find(({ id }) => id === post.id)?.stage.kind;
      if (kind !== post.stage.kind) {
        waits.delete(post.id);
        const rest = kind && restIn[kind];
        if (rest) {
          waitFor(post.id, rest);
        }
      }
    }
    // Saved before anything is deleted, and an empty list is saved too: closed in between, the next
    // start finds the record and sweeps up what is left.
    io.storage.write(owner, JSON.stringify(posts));
    if (lostSome(wantedFiles(before), wantedFiles(posts))) {
      io.files.sweep(owner, wantedFiles(posts));
    }
    const uploading = uploadingIds(posts);
    if (lostSome(uploadingIds(before), uploading)) {
      io.parts.sweep((postId) => uploading.has(postId));
    }
    show({ posts });
    followPhone();
  };
  const tell = (event: PostEvent) => setPosts(stepPosts(state.posts, event));

  const showWaiting = () => {
    const waiting = state.posts.filter(
      (post) => post.stage.kind === 'uploading' && isWaiting(post) && (waits.get(post.id)?.pause ?? 0) >= WORTH_SAYING,
    );
    if (waiting.length !== state.waitingToRetry.size || waiting.some(({ id }) => !state.waitingToRetry.has(id))) {
      show({ waitingToRetry: new Set(waiting.map(({ id }) => id)) });
    }
  };

  /** The token can change hands a moment before the queue hears about it, so every request checks. */
  const asOwner =
    <Reply>(request: (post: VideoPost) => Promise<Reply>) =>
    async (post: VideoPost): Promise<Reply> => {
      if (!(await io.isOwner(post.owner))) {
        throw new NotSignedInYet();
      }
      return request(post);
    };
  const server: PostEngineIO['server'] = {
    post: asOwner(io.server.post),
    find: asOwner(io.server.find),
    remove: asOwner(io.server.remove),
  };
  const explain = (error: unknown): Trouble =>
    error instanceof NotSignedInYet ? { kind: 'later', ms: NOT_OWNER_YET } : io.explain(error);

  const stopUpload = () => {
    upload?.stop.abort();
    if (state.sending.id !== null) {
      show({ sending: NOTHING_SENDING });
    }
  };

  const finishUpload = (id: string, outcome: UploadOutcome) => {
    if (outcome.kind === 'failed') {
      tell({ type: 'failed', id, reason: outcome.reason });
      return;
    }
    if (outcome.kind !== 'dropped') {
      tell({ type: outcome.kind, id });
      return;
    }
    const trouble = explain(outcome.error);
    if (trouble.kind === 'refused') {
      tell({ type: 'failed', id, reason: trouble.reason });
      return;
    }
    // Counted on the server too: a part can land and only its answer get lost.
    const progressed = outcome.partsThere > (partsThere.get(id) ?? 0);
    partsThere.set(id, Math.max(outcome.partsThere, partsThere.get(id) ?? 0));
    const tried = progressed ? 0 : (waits.get(id)?.count ?? 0);
    // Without a signal or with the app away it says nothing about this video, so it does not count.
    const counts = trouble.kind === 'dropped' && phone?.online === true && phone.front;
    if (counts && tried >= RETRY_AFTER.length) {
      io.report(outcome.error);
      tell({ type: 'failed', id, reason: 'kept-dropping' });
      return;
    }
    const pause = trouble.kind === 'later' ? trouble.ms : RETRY_AFTER[counts ? tried : 0];
    waitFor(id, pause, counts ? tried + 1 : tried);
  };

  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        io.clearTimer(alarm);
        signal.removeEventListener('abort', wake);
        resolve();
      };
      const alarm = io.setTimer(wake, ms);
      signal.addEventListener('abort', wake);
    });

  const startUpload = (post: VideoPost) => {
    const { id } = post;
    const stop = new AbortController();
    const { signal } = stop;
    const alone = goesOnAlone(post, systemCarriesOn);
    upload = { id, alone, stop };
    show({ sending: { id, allHandedOver: false } });
    void uploadPost(
      post,
      { ask: server.post, isWhole, parts: io.parts, sleep },
      {
        signal,
        goesOnAlone: alone,
        mayStillBeSending: leftWithSystem.has(id),
        tell,
        onAllHandedOver: () => show({ sending: { id, allHandedOver: true } }),
        onSystemDone: () => leftWithSystem.delete(id),
      },
    )
      .catch((error: unknown): UploadOutcome => ({ kind: 'dropped', error, partsThere: 0 }))
      .then((outcome) => {
        upload = null;
        if (!signal.aborted) {
          show({ sending: NOTHING_SENDING });
          finishUpload(id, outcome);
        }
        pump();
      });
  };

  /** Looks again later, a little less often every time. */
  const checkLater = (id: string, misses: number) => {
    const count = (waits.get(id)?.count ?? 0) + 1;
    waitFor(id, Math.min(FIRST_CHECK_AFTER * 1.5 ** count, SLOWEST_CHECK), count, misses);
  };

  const startCheck = (post: VideoPost) => {
    const { id } = post;
    const misses = waits.get(id)?.misses ?? 0;
    errand = id;
    void checkPost(post, { server, explain })
      .then((outcome) => {
        if (outcome.kind === 'settled') {
          tell(outcome.event);
        } else if (outcome.kind === 'not-yet') {
          checkLater(id, 0);
        } else if (misses + 1 >= MISSES_BEFORE_GONE) {
          tell({ type: 'forgotten', id });
        } else {
          checkLater(id, misses + 1);
        }
      })
      .catch(() => checkLater(id, misses))
      .then(() => {
        errand = null;
        pump();
      });
  };

  /** Starts whatever can start now, and sets one alarm for whatever can start later. */
  function pump(): void {
    if (timer !== null) {
      io.clearTimer(timer);
      timer = null;
    }
    showWaiting();
    if (owner === null || phone === null) {
      return;
    }
    const next = nextUp(state.posts, phone, systemCarriesOn);
    if (upload === null && next && !isWaiting(next)) {
      startUpload(next);
    }
    // Not while its own upload settles: a delete that overtakes the request would delete nothing.
    const due = state.posts.find(
      (post) =>
        (post.stage.kind === 'processing' || post.stage.kind === 'stopping' || post.stage.kind === 'live') &&
        post.id !== upload?.id &&
        !isWaiting(post),
    );
    if (errand === null && due && phone.online && phone.front) {
      startCheck(due);
    }
    const alarms = state.posts.flatMap((post) => (isWaiting(post) ? [waits.get(post.id)?.until ?? 0] : []));
    if (alarms.length > 0) {
      timer = io.setTimer(pump, Math.min(...alarms) - io.now());
    }
  }

  const onPhone = (now: PhoneState) => {
    const cameBack = (now.online && !phone?.online) || (now.front && !phone?.front);
    phone = now;
    if (cameBack) {
      state.posts.filter(({ stage }) => stage.kind !== 'live').forEach(({ id }) => waits.delete(id));
    }
    const running = upload && !upload.stop.signal.aborted ? find(upload.id) : undefined;
    if (running && mustStop(running, now, systemCarriesOn)) {
      if (holdOn(running, now, systemCarriesOn) === 'away') {
        show({ pausedWhileAway: new Set([running.id]) });
      }
      stopUpload();
    }
    show({ phone: now });
    pump();
  };

  /** Only listens to the phone while there is a video to send. */
  function followPhone(): void {
    const wanted = owner !== null && state.posts.length > 0;
    if (wanted && unwatchPhone === null) {
      unwatchPhone = io.watchPhone(onPhone);
    } else if (!wanted && unwatchPhone !== null) {
      unwatchPhone();
      unwatchPhone = null;
      phone = null;
    }
  }

  const load = (nextOwner: string): Posts => {
    const saved = io.storage.read(nextOwner);
    if (saved === null) {
      return [];
    }
    const posts = wakePosts(parseVideoPosts(saved, nextOwner), isWhole);
    const uploading = uploadingIds(posts);
    io.files.sweep(nextOwner, wantedFiles(posts));
    io.parts.sweep((postId) => uploading.has(postId));
    if (posts.length > 0) {
      io.storage.write(nextOwner, JSON.stringify(posts));
    } else {
      io.storage.remove(nextOwner);
    }
    posts.filter(({ handedOver }) => handedOver).forEach(({ id }) => leftWithSystem.add(id));
    return posts;
  };

  function setOwner(next: string | null): void {
    if (next === owner) {
      return;
    }
    const isAtWork = atWork?.setOwner === setOwner;
    if (next !== null) {
      if (!isAtWork) {
        atWork?.setOwner(null);
      }
      atWork = { owner: next, setOwner };
    } else if (isAtWork) {
      atWork = null;
    }
    stopUpload();
    waits.clear();
    partsThere.clear();
    leftWithSystem.clear();
    owner = next;
    show({
      posts: next === null ? [] : load(next),
      waitingToRetry: new Set(),
      pausedWhileAway: new Set(),
    });
    followPhone();
    pump();
  }

  return {
    setOwner,
    async post({ uri, climb, edit, clipMs }) {
      const poster = owner;
      if (poster === null) {
        throw new PostNotQueued('signed-out');
      }
      const bytes = io.files.sizeOf(uri);
      if (!bytes || bytes > MAX_BYTES) {
        throw new PostNotQueued(bytes ? 'too-large' : 'file-gone');
      }
      const id = io.makeId();
      const file = io.files.nameFor(id, uri);
      setPosts([
        ...state.posts,
        {
          version: 1,
          id,
          owner: poster,
          climb,
          edit,
          clipMs,
          file,
          bytes,
          stage: { kind: 'copying' },
          percent: 0,
          asked: false,
          handedOver: false,
          mobileData: 'unasked',
        },
      ]);
      try {
        await io.files.keep(uri, poster, file);
      } catch (error) {
        io.report(error);
        tell({ type: 'forgotten', id });
        throw new PostNotQueued(io.files.sizeOf(uri) ? 'phone-full' : 'file-gone');
      }
      tell({ type: 'copied', id });
      if (!find(id)) {
        // Taken back or signed out during the copy. What was left to keep is in that account's record.
        const kept = owner === poster ? state.posts : parseVideoPosts(io.storage.read(poster), poster);
        io.files.sweep(poster, wantedFiles(kept));
      }
      pump();
      return id;
    },
    tryAgain(id) {
      const newId = io.makeId();
      tell({ type: 'try-again', id, newId });
      pump();
      return find(newId) ? newId : id;
    },
    discard(id) {
      if (upload?.id === id) {
        stopUpload();
      }
      tell({ type: 'discarded', id });
      pump();
    },
    chooseData(id, mobileData) {
      tell({ type: 'chose-data', id, mobileData });
      const post = find(id);
      // Told to wait for Wi-Fi, it may not stay with the system, which would finish it over mobile data.
      // Told not to, it can go there now.
      if (post && upload?.id === id && upload.alone !== goesOnAlone(post, systemCarriesOn)) {
        stopUpload();
      }
      pump();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
