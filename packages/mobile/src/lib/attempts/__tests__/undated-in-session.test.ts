import { beforeEach, expect, it, vi } from 'vitest';

const { files } = vi.hoisted(() => ({ files: new Map<string, number>() }));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get size() {
      return files.get(this.uri) ?? 0;
    }
    get exists() {
      return files.has(this.uri);
    }
    async copy(destination: { uri: string }) {
      files.set(destination.uri, this.size);
    }
    async move(destination: { uri: string }) {
      await this.copy(destination);
      files.delete(this.uri);
      this.uri = destination.uri;
    }
  },
  Paths: { cache: { uri: 'cache/' }, availableDiskSpace: 2_000_000_000 },
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));

import { Archive } from '../archive';
import { storedClip } from '../catalog';
import { lostVideos } from '../link-rows';
import { parseManifest, restoreManifest } from '../manifests';
import { moveAttempts } from '../move-attempts';
import { bringInto } from '../review-session';
import type { AttemptProject } from '../types';
import { project as onLog, testCatalog } from './fixtures';

// A video whose file doesn't say when it was filmed, imported from the list of one session.

const hour = 3_600_000;
const start = 1_700_000_000_000;
const evening = { id: 'evening', startedAt: start, endedAt: start + 2 * hour };
const other = { ...evening, id: 'other' };
const video = { uri: 'library/one', durationMs: 12_000, width: 720, height: 1280 };
/** A climb without a log, so without a session of its own. */
const project: AttemptProject = { ...onLog, sessionId: null };

async function phone() {
  const { catalog } = await testCatalog();
  const archive = new Archive('me', 'owner', 'private', catalog, () => true, vi.fn());
  /** What the session has: its two counts, and the videos that its list shows. */
  const seenIn = async (session: typeof evening) => {
    const listed = (await archive.list({ session })).map(({ id }) => id);
    const { waiting, saved } = await archive.sessionVideos(session);
    expect([saved, (await archive.extent({ session })).count]).toEqual([listed.length, listed.length]);
    return { waiting, listed };
  };
  const bringIn = async (recordedAt?: number, session?: string) => {
    const { id } = await archive.importForReview({ ...video, recordedAt });
    if (session) {
      bringInto(session, id);
    }
    return id;
  };
  const save = async (id: string, on = project) => {
    await archive.updateReview([id], { project: on, outcome: 'try' });
    await archive.finishReview([id]);
  };
  return { archive, catalog, seenIn, bringIn, save };
}

beforeEach(() => {
  files.clear();
  files.set(video.uri, 4096);
});

it('stays in the session it was imported for when it is saved on a climb without a log', async () => {
  const { seenIn, bringIn, save } = await phone();
  const id = await bringIn(undefined, 'evening');
  expect(await seenIn(evening)).toEqual({ waiting: 1, listed: [] });
  await save(id);
  expect(await seenIn(evening)).toEqual({ waiting: 0, listed: [id] });
  expect(await seenIn(other)).toEqual({ waiting: 0, listed: [] });
});

it('stays there when it gets another climb or loses its log, and goes with a log of another session', async () => {
  const { archive, seenIn, bringIn, save } = await phone();
  const id = await bringIn(undefined, 'evening');
  await save(id, { ...onLog, sessionId: 'evening', tickUuid: 'log' });
  expect((await seenIn(evening)).listed).toEqual([id]);
  await archive.attach([id], null, null);
  await moveAttempts(archive, [id], { ...project, climbUuid: 'next door' });
  expect((await seenIn(evening)).listed).toEqual([id]);
  await archive.attach([id], 'their log', 'other');
  expect((await seenIn(evening)).listed).toEqual([]);
  expect((await seenIn(other)).listed).toEqual([id]);
});

it('leaves a dated video to its own clock, whichever session it was imported from', async () => {
  const { archive, seenIn, bringIn, save } = await phone();
  const lastWeek = await bringIn(start - 100 * hour, 'evening');
  const thatNight = await bringIn(start + hour);
  await save(lastWeek);
  await save(thatNight);
  expect((await seenIn(evening)).listed).toEqual([thatNight]);
  expect((await archive.list({})).map(({ undated }) => undated)).toEqual([undefined, undefined]);
});

it('never takes the time it came in for the time it was filmed', async () => {
  const { archive, catalog, seenIn, bringIn, save } = await phone();
  const now = { id: 'now', startedAt: Date.now() - hour, endedAt: Date.now() + hour };
  await save(await bringIn());
  // Straight to a climb, without sorting.
  await archive.importVideo(project, video);
  expect((await seenIn(now)).listed).toEqual([]);
  expect((await archive.list({})).map(({ undated }) => undated)).toEqual([{ sessionId: null }, { sessionId: null }]);
  // On a new phone only its length and size tell which one it is.
  await catalog.db.runAsync("INSERT INTO sources(id,state) SELECT id,'unmatched' FROM clips", []);
  expect((await lostVideos(catalog.db)).map(({ filmedMs }) => filmedMs)).toEqual([null, null]);
});

it('lists it after the ones with a time, on every page', async () => {
  const { archive, bringIn, save } = await phone();
  const unknown = await bringIn(undefined, 'evening');
  const early = await bringIn(start);
  const late = await bringIn(start + hour);
  for (const id of [unknown, early, late]) {
    await save(id);
  }
  const page = async (offset: number) =>
    (await archive.list({ session: evening, limit: 1, offset })).map(({ id }) => id);
  expect([await page(0), await page(1), await page(2)]).toEqual([[late], [early], [unknown]]);
});

it('may have been a go before any send, whichever moment is asked about', async () => {
  const { archive, bringIn, save } = await phone();
  const unknown = await bringIn();
  const early = await bringIn(start);
  for (const id of [unknown, early, await bringIn(start + hour)]) {
    await save(id);
  }
  const { boardName, climbUuid } = project;
  const before = await archive.catalog.list({ boardName, climbUuid, until: start + 1 });
  expect(before.map(({ id }) => id)).toEqual([early, unknown]);
});

it('takes the parts cut from it along', async () => {
  const { archive, seenIn, bringIn, save } = await phone();
  const originalId = await bringIn(undefined, 'evening');
  const turn = { originalId, matchesOriginal: async () => true, signal: new AbortController().signal };
  const part = await archive.importForReview(video, turn);
  expect((await seenIn(evening)).waiting).toBe(2);
  await save(part.id);
  expect(await seenIn(evening)).toEqual({ waiting: 1, listed: [part.id] });
});

it('is in that session on their other phone too', async () => {
  const here = await phone();
  const id = await here.bringIn(undefined, 'evening');
  await here.save(id);
  const row = await here.catalog.find(id);
  const sent = JSON.stringify({ version: 1, owner: 'me', clip: storedClip(row!), revision: 5, digest: 'a'.repeat(64) });
  const there = await phone();
  await restoreManifest(there.catalog, parseManifest(sent, 'me', id, 5));
  expect((await there.seenIn(evening)).listed).toEqual([id]);
});
