// A phone, a network and a server for the queue's tests. Time is the test runner's fake clock.

import { vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { createPostEngine } from '../post-engine';
import type { NewPost, PostEngine, PostEngineIO, PostResult, Trouble } from '../post-engine-io';
import type { UploadTicket, VideoPart } from '../post-upload';
import type { PhoneState, VideoPost } from '../video-post';
import { createPostViews } from '../post-views';
import type { FakeUploader } from './fake-uploader';

export const MB = 1024 * 1024;
export const PART = 8 * MB;
/** How long one part takes. */
export const PART_MS = 1_000;

export class Refused extends Error {
  constructor(readonly trouble: Trouble) {
    super('refused');
  }
}
export const connectionLost = () => new Error('Network request failed');

type Row = { bytes: number; owner: string; parts: Set<number>; result: PostResult };

export function fakeServer() {
  const rows = new Map<string, Row>();
  let links = 0;
  const server = {
    rows,
    asked: [] as string[],
    /** The board of each request for an upload. */
    boards: [] as (string | null)[],
    removed: [] as string[],
    /** One entry per request to come: what to do instead of answering. */
    trouble: [] as ('lose the reply' | Error | null)[],
    findTrouble: [] as Error[],
    removeTrouble: [] as Error[],
    expireLinks: () => (links += 1),
    finish: (id: string, result: PostResult) => {
      const row = rows.get(id);
      if (row) {
        row.result = result;
      }
    },
    receive(url: string) {
      const [, id = '', part, made] = /^https:\/\/parts\/(.+)\/(\d+)\?(\d+)$/.exec(url) ?? [];
      const row = rows.get(id);
      if (!row || Number(made) !== links) {
        throw new Error('404');
      }
      row.parts.add(Number(part));
      if (row.parts.size === Math.ceil(row.bytes / PART) && row.result.state === 'UPLOADING') {
        row.result = { state: 'PROCESSING', failure: null };
      }
    },
    async post(post: VideoPost): Promise<UploadTicket> {
      server.asked.push(post.id);
      server.boards.push(post.boardUuid);
      const trouble = server.trouble.shift() ?? null;
      if (trouble instanceof Error) {
        throw trouble;
      }
      const { id, bytes, owner } = post;
      if (server.removed.includes(id)) {
        return { state: 'REMOVED', failure: null, partSize: PART, urls: [], uploadedParts: [] };
      }
      const row = rows.get(id) ?? { bytes, owner, parts: new Set(), result: { state: 'UPLOADING', failure: null } };
      rows.set(id, row);
      if (trouble === 'lose the reply') {
        throw connectionLost();
      }
      const urls = Array.from({ length: Math.ceil(bytes / PART) }, (_, at) => `https://parts/${id}/${at + 1}?${links}`);
      const { state, failure } = row.result;
      return { state, failure, partSize: PART, urls: state === 'UPLOADING' ? urls : [], uploadedParts: [...row.parts] };
    },
    async find({ id }: VideoPost): Promise<PostResult | null> {
      const trouble = server.findTrouble.shift();
      if (trouble) {
        throw trouble;
      }
      return rows.get(id)?.result ?? null;
    },
    async remove({ id }: VideoPost): Promise<void> {
      const trouble = server.removeTrouble.shift();
      if (trouble) {
        throw trouble;
      }
      rows.delete(id);
      server.removed.push(id);
    },
  };
  return server;
}
export type FakeServer = ReturnType<typeof fakeServer>;

/** What stays when the app is closed. */
export function fakeDisk() {
  return {
    records: new Map<string, string>(),
    picked: new Map<string, number>(),
    kept: new Map<string, number>(),
    parts: new Map<string, number>(),
    free: 10_000 * MB,
  };
}
export type FakeDisk = ReturnType<typeof fakeDisk>;

type Options = {
  disk?: FakeDisk;
  server?: FakeServer;
  systemCarriesOn?: boolean;
  phone?: Partial<PhoneState>;
  /** The native side. It outlives the app, so give it to the next start too. */
  uploader?: FakeUploader;
  /** Null until the test tells it. */
  silent?: boolean;
};

/** One start of the app. Give the next one the same disk and server to start it again. */
export function startApp({
  disk = fakeDisk(),
  server = fakeServer(),
  systemCarriesOn = true,
  uploader,
  ...options
}: Options = {}) {
  let state: PhoneState = { online: true, metered: false, front: true, keptRunning: false, ...options.phone };
  let closed = false;
  const watchers = new Set<(phone: PhoneState) => void>();
  const sending = new Map<string, { bytes: number; alone: boolean }>();
  const app = {
    disk,
    server,
    uploader,
    /** Parts under way right now. */
    sending,
    mostAtOnce: 0,
    partTrouble: [] as ('lose the reply' | Error)[],
    signedIn: null as string | null,
    copy: async () => {},
    /** Runs before a part's file is there. */
    cut: async () => {},
    reported: [] as unknown[],
    watchers,
    setPhone(change: Partial<PhoneState>) {
      state = { ...state, ...change };
      watchers.forEach((watch) => watch(state));
    },
    /** The phone closes the app: nothing it was doing goes on, and nothing gets to clean up. */
    close() {
      closed = true;
      uploader?.appClosed();
      vi.clearAllTimers();
    },
  };
  const keyOf = (id: string, part: number) => `${id}-${part}`;

  const io: PostEngineIO = {
    storage: {
      read: (owner) => disk.records.get(owner) ?? null,
      write: (owner, posts) => {
        if (closed) {
          throw new Error('Saved after the app was closed');
        }
        disk.records.set(owner, posts);
      },
      remove: (owner) => void disk.records.delete(owner),
      owners: () => [...disk.records.keys()],
    },
    files: {
      sizeOf: (uri) => disk.picked.get(uri) ?? null,
      nameFor: (id) => `${id}.mp4`,
      async keep(uri, owner, file) {
        const bytes = disk.picked.get(uri);
        await app.copy();
        disk.kept.set(`${owner}/${file}`, bytes ?? 0);
      },
      keptSize: (owner, file) => disk.kept.get(`${owner}/${file}`) ?? null,
      sweep(owner, wanted) {
        for (const path of disk.kept.keys()) {
          if (path.startsWith(`${owner}/`) && !wanted.has(path.slice(owner.length + 1))) {
            disk.kept.delete(path);
          }
        }
      },
      clear(except) {
        for (const path of disk.kept.keys()) {
          if (!path.startsWith(`${except}/`)) {
            disk.kept.delete(path);
          }
        }
      },
    },
    systemCarriesOn,
    parts: {
      native: uploader?.native,
      hasRoom: ({ id }, { number, length }) =>
        disk.parts.get(keyOf(id, number)) === length ||
        length <= disk.free - [...disk.parts.values()].reduce((sum, each) => sum + each, 0),
      async write({ id }, { number, length }) {
        await app.cut();
        disk.parts.set(keyOf(id, number), length);
      },
      send: ({ id }, part: VideoPart, { signal, alone, onSent }) =>
        new Promise((resolve, reject) => {
          const key = keyOf(id, part.number);
          sending.set(key, { bytes: part.length, alone });
          app.mostAtOnce = Math.max(app.mostAtOnce, sending.size);
          const settle = (end: () => void) => {
            clearTimeout(half);
            clearTimeout(whole);
            sending.delete(key);
            end();
          };
          const half = setTimeout(() => onSent(part.length / 2), PART_MS / 2);
          const whole = setTimeout(() => {
            const trouble = app.partTrouble.shift();
            settle(() => {
              try {
                if (trouble instanceof Error) {
                  throw trouble;
                }
                server.receive(part.url);
                if (trouble) {
                  throw connectionLost();
                }
                resolve();
              } catch (error) {
                reject(error as Error);
              }
            });
          }, PART_MS);
          signal.addEventListener('abort', () => settle(() => reject(new Error('aborted'))));
        }),
      sweep(isWanted) {
        uploader?.sweep((id) => isWanted(id, 0));
        for (const key of disk.parts.keys()) {
          const [, id = '', part] = /^(.+)-(\d+)$/.exec(key) ?? [];
          if (!isWanted(id, Number(part))) {
            disk.parts.delete(key);
          }
        }
      },
    },
    // Looked up each time, so a test can spy on them.
    server: {
      post: (post) => server.post(post),
      find: (post) => server.find(post),
      remove: (post) => server.remove(post),
    },
    explain: (error) => (error instanceof Refused ? error.trouble : { kind: 'dropped' }),
    isOwner: async (owner) => owner === app.signedIn,
    watchPhone(listener) {
      watchers.add(listener);
      if (!options.silent) {
        void Promise.resolve().then(() => watchers.has(listener) && listener(state));
      }
      return () => watchers.delete(listener);
    },
    makeId: uuidOf,
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    report: (error) => app.reported.push(error),
  };
  const engine: PostEngine = createPostEngine(io);
  const views = createPostViews(engine.getState, ({ owner, file }) => `${owner}/${file}`);
  return Object.assign(app, {
    io,
    engine,
    views,
    signIn(owner: string | null) {
      app.signedIn = owner;
      engine.setOwner(owner);
    },
    view: (id: string) => views.byId(id),
    status: (id: string) => views.byId(id)?.status.kind ?? null,
    percent: (id: string) => views.byId(id)?.percent ?? null,
    pick: (bytes = 30 * MB, more: Partial<NewPost> = {}): NewPost => {
      const uri = `picked-${disk.picked.size + 1}`;
      disk.picked.set(uri, bytes);
      return {
        uri,
        climb: CLIMB,
        boardUuid: null,
        logUuid: null,
        isBoundToLog: false,
        edit: defaultEdit(20_000),
        clipMs: 20_000,
        isCut: false,
        ...more,
      };
    },
  });
}
export type FakeApp = ReturnType<typeof startApp>;

export function signedIn(options?: Options, owner = 'alex'): FakeApp {
  const app = startApp(options);
  app.signIn(owner);
  return app;
}

/** Closed by the phone, and opened again. */
export function restart(app: FakeApp, options?: Options): FakeApp {
  app.close();
  return signedIn({ disk: app.disk, server: app.server, uploader: app.uploader, ...options });
}

export const CLIMB = { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false };

let ids = 0;
/** The saved list only takes real ids back. */
const uuidOf = () => `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`;

export const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Lets everything that needs no time happen. */
export const settle = () => wait(0);
