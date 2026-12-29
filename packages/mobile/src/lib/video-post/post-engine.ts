// Sends one account's videos, one at a time, whatever the phone does in the meantime. The rules are
// in post-queue.ts and one go at an upload is in post-upload.ts. This part keeps the list on the
// phone, picks what to do next, waits, and tries again.

import { asOwner, NotSignedInYet } from './owner-server';
import { parseVideoPosts, type UnreadPost } from './parse-video-post';
import { checkPost } from './post-check';
import { PostNotQueued, type PostEngine, type PostEngineIO, type PostsState, type Trouble } from './post-engine-io';
import {
  goesOnAlone,
  holdForNextPart,
  holdOn,
  isRunningNow,
  leftToSend,
  mustStop,
  nextUp,
  stepPosts,
  takeBackAll,
  wakePosts,
  type PostEvent,
  type Posts,
} from './post-queue';
import { uploadPost, type UploadOutcome } from './post-upload';
import { startWork, stopWork } from './posts-at-work';
import { filesToKeep, toSave, uploadingIds } from './saved-posts';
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
/** A sign-out waits this long for the server to hear what the climber took back. */
const TAKES_BACK_WITHIN = 3 * SECOND;

/** Shown until the phone has said otherwise. Nothing starts before it has. */
const ASSUMED: PhoneState = { online: true, metered: false, front: true, keptRunning: false };
const NOTHING_SENDING = { id: null, allHandedOver: false };

/** How long a post rests in a stage before the engine looks at it. The other stages don't wait. */
const restIn: Partial<Record<PostStage['kind'], number>> = { processing: FIRST_CHECK_AFTER, live: LIVE_STAYS };

type Wait = { until: number; pause: number; count: number; misses: number };

const lostSome = (before: ReadonlySet<string>, after: ReadonlySet<string>) =>
  [...before].some((each) => !after.has(each));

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
  /** Called as soon as nothing is on its way to the server. */
  const whenAllIsStill = new Set<() => void>();
  const waits = new Map<string, Wait>();
  /** How many parts had landed at the last look, by post. */
  const partsThere = new Map<string, number>();
  /** Posts whose parts the system got in an earlier start of the app. */
  const leftWithSystem = new Set<string>();
  /** Saved posts that this version can't read. They stay in the list, and their videos stay too. */
  let unread: readonly UnreadPost[] = [];

  const show = (change: Partial<PostsState>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const find = (id: string) => state.posts.find((post) => post.id === id);
  const isWhole = (post: VideoPost) => io.files.keptSize(post.owner, post.file) === post.bytes;
  const isWaiting = ({ id }: VideoPost) => (waits.get(id)?.until ?? 0) > io.now();
  const waitFor = (id: string, pause: number, count = 0, misses = 0) =>
    waits.set(id, { until: io.now() + pause, pause, count, misses });

  const sweepParts = (posts: Posts) => {
    const uploading = uploadingIds(posts);
    io.parts.sweep((postId) => uploading.has(postId));
  };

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
    io.storage.write(owner, toSave(posts, unread));
    const wanted = filesToKeep(posts, unread);
    if (lostSome(filesToKeep(before, unread), wanted)) {
      io.files.sweep(owner, wanted);
    }
    if (lostSome(uploadingIds(before), uploadingIds(posts))) {
      sweepParts(posts);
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

  const server = asOwner(io);
  const explain = (error: unknown): Trouble =>
    error instanceof NotSignedInYet ? { kind: 'later', ms: NOT_OWNER_YET } : io.explain(error);

  const stopUpload = () => {
    upload?.stop.abort();
    if (state.sending.id !== null) {
      show({ sending: NOTHING_SENDING });
    }
  };

  const finishUpload = (id: string, outcome: UploadOutcome) => {
    if (outcome.kind === 'held') {
      return;
    }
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
    // Without a signal or with the app away it says nothing about this video, so it does not count. Kept running, the
    // app tries for real, and an uncounted retry every second would go on all the while.
    const counts = trouble.kind === 'dropped' && phone?.online === true && isRunningNow(phone);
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
        holdNow() {
          const now = find(id);
          return !now || !phone ? 'gone' : holdForNextPart(now, phone, systemCarriesOn);
        },
        tell,
        onAllHandedOver: () => show({ sending: { id, allHandedOver: true } }),
        onSystemDone: () => leftWithSystem.delete(id),
      },
    )
      .catch((error: unknown): UploadOutcome => ({ kind: 'dropped', error, partsThere: 0 }))
      .then((outcome) => {
        upload = null;
        if (signal.aborted) {
          // Stopped while it wrote a part, it finished that file after the sweep.
          const isUploading = uploadingIds(state.posts).has(id);
          io.parts.sweep((postId) => isUploading || postId !== id);
        } else {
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
    const { id, stage } = post;
    const misses = waits.get(id)?.misses ?? 0;
    errand = id;
    // Taken back while the server answered, it is another question by now, and that one is due at once.
    const isStillAsked = () => find(id)?.stage.kind === stage.kind;
    void checkPost(post, misses, server)
      .then((outcome) => {
        if (!isStillAsked()) {
          return;
        }
        if (outcome.kind !== 'settled') {
          checkLater(id, outcome.kind === 'not-listed' ? misses + 1 : 0);
          return;
        }
        const { event } = outcome;
        if (event.type === 'failed' && event.reason === 'expired' && isWhole(post)) {
          // The parts came in too slowly, on a phone that was off or away. Nothing is wrong with the video.
          tell({ type: 'start-over', id, newId: io.makeId() });
        }
        // Changes nothing for one that just started over.
        tell(event);
      })
      .catch(() => {
        if (isStillAsked()) {
          checkLater(id, misses);
        }
      })
      .then(() => {
        errand = null;
        pump();
      });
  };

  function pump(): void {
    startWhatCan();
    if (upload === null && errand === null) {
      whenAllIsStill.forEach((tellIt) => tellIt());
    }
  }

  /** Starts whatever can start now, and sets one alarm for whatever can start later. */
  function startWhatCan(): void {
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
    // Kept running, it sees a video go live and the app can say so with the phone locked.
    if (errand === null && due && phone.online && isRunningNow(phone)) {
      startCheck(due);
    }
    const alarms = state.posts.flatMap((post) => (isWaiting(post) ? [waits.get(post.id)?.until ?? 0] : []));
    if (alarms.length > 0) {
      timer = io.setTimer(pump, Math.min(...alarms) - io.now());
    }
  }

  const onPhone = (now: PhoneState) => {
    // Only the screen: a task that starts to keep the app running is no climber coming back.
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
    const found = parseVideoPosts(saved, nextOwner);
    const posts = wakePosts(found.posts, isWhole);
    unread = found.unread;
    io.files.sweep(nextOwner, filesToKeep(posts, unread));
    sweepParts(posts);
    if (posts.length + unread.length > 0) {
      io.storage.write(nextOwner, toSave(posts, unread));
    } else {
      io.storage.remove(nextOwner);
    }
    posts.filter(({ handedOver }) => handedOver).forEach(({ id }) => leftWithSystem.add(id));
    return posts;
  };

  /** Stops what is on its way and has the server delete it, as long as that takes no longer than a sign-out may. */
  const takeBack = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        io.clearTimer(alarm);
        whenAllIsStill.delete(done);
        resolve();
      };
      const alarm = io.setTimer(done, TAKES_BACK_WITHIN);
      whenAllIsStill.add(done);
      stopUpload();
      setPosts(takeBackAll(state.posts));
      waits.clear();
      pump();
    });

  function setOwner(next: string | null): void {
    if (next === owner) {
      return;
    }
    if (next === null) {
      stopWork(setOwner);
    } else {
      startWork({ owner: next, setOwner, takeBack, leftToSend: () => leftToSend(state.posts).length });
    }
    stopUpload();
    waits.clear();
    partsThere.clear();
    leftWithSystem.clear();
    unread = [];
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
    async post(input) {
      const {
        id = io.makeId(),
        uri,
        climb,
        boardUuid,
        logUuid,
        isBoundToLog,
        edit,
        clipMs,
        isCut,
        attempt,
        expectedOwner,
        waitForWifi,
      } = input;
      const poster = owner;
      if (poster === null || (expectedOwner !== undefined && expectedOwner !== poster)) {
        throw new PostNotQueued('signed-out');
      }
      const bytes = io.files.sizeOf(uri);
      if (!bytes || bytes > MAX_BYTES) {
        throw new PostNotQueued(bytes ? 'too-large' : 'file-gone');
      }
      const file = io.files.nameFor(id, uri);
      setPosts([
        ...state.posts,
        {
          version: 1,
          id,
          owner: poster,
          climb,
          boardUuid,
          logUuid,
          isBoundToLog,
          edit,
          clipMs,
          file,
          bytes,
          isCut,
          stage: { kind: 'copying' },
          percent: 0,
          landed: 0,
          asked: false,
          handedOver: false,
          startedOver: false,
          earlierIds: [],
          mobileData: waitForWifi ? 'wait' : 'unasked',
          attempt,
        },
      ]);
      try {
        await io.files.keep(uri, poster, file);
      } catch {
        tell({ type: 'forgotten', id });
        // The next one may have waited for this copy.
        pump();
        // Not the phone's own error: it names the folder, which is named after the account.
        const notQueued = new PostNotQueued(io.files.sizeOf(uri) ? 'phone-full' : 'file-gone');
        io.report(notQueued);
        throw notQueued;
      }
      tell({ type: 'copied', id });
      if (!find(id)) {
        // Taken back or signed out during the copy. What was left to keep is in that account's record.
        const kept =
          owner === poster ? { posts: state.posts, unread } : parseVideoPosts(io.storage.read(poster), poster);
        io.files.sweep(poster, filesToKeep(kept.posts, kept.unread));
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
    linked: (id) => tell({ type: 'linked', id }),
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
