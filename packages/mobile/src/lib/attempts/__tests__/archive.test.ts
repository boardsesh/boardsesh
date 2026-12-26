import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, project, testCatalog } from './fixtures';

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
    async move(destination: { uri: string }) {
      await this.copy(destination);
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    async copy(destination: { uri: string }) {
      files.set(destination.uri, this.size);
    }
    delete() {
      files.delete(this.uri);
    }
  },
  Paths: { cache: { uri: 'cache/' }, availableDiskSpace: 2_000_000_000 },
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));
import { Archive } from '../archive';

async function phone() {
  const { db, catalog } = await testCatalog();
  let current = true;
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => current,
    async () => db.close(),
  );
  return {
    archive,
    catalog,
    retire: () => {
      current = false;
    },
  };
}

beforeEach(() => files.clear());
const video = { uri: 'cache/recording', durationMs: 12000, width: 720, height: 1280 };

describe('Device-only attempts', () => {
  it('moves only disposable copies, keeps camera originals and never stores a path', async () => {
    const { archive, catalog } = await phone();
    files.set(video.uri, 2400);
    files.set('photos/clip', 2000);
    const [first, second] = await Promise.all([
      archive.importVideo(project, video),
      archive.importVideo(project, { ...video, uri: 'photos/clip' }),
    ]);
    expect(files.has(video.uri)).toBe(false);
    expect(files.has('photos/clip')).toBe(true);
    expect(archive.uri(first.id)).toBe('private/' + first.id + '.mp4');
    expect(second.attemptNumber).toBe(2);
    expect((await catalog.find(first.id))?.payload).not.toContain('recording');
    await archive.update(first.id, { tickUuid: 'queued' });
    expect(await archive.list({ ...project, tickUuid: 'queued' })).toHaveLength(1);
    await archive.close();
  });
  it('recovers the rename on either side of a crash, without exposing a partial copy', async () => {
    const { archive, catalog } = await phone();
    for (const [suffix, bytes] of [
      ['incoming', 100],
      ['mp4', 100],
      ['incoming', 90],
    ] as const) {
      const clip = fixture({ bytes });
      await catalog.stage({ ...clip, bytes: 100 });
      files.set('private/' + clip.id + '.' + suffix, bytes);
      await archive.recover();
      expect(archive.uri(clip.id) !== null).toBe(bytes === 100);
    }
    expect((await archive.list(project)).filter((clip) => clip.local)).toHaveLength(2);
    await archive.close();
  });
  it('refuses stale callers, invalid media and path components', async () => {
    const { archive, retire } = await phone();
    await expect(archive.importVideo(project, video)).rejects.toThrow();
    expect(archive.uri('../private')).toBeNull();
    files.set(video.uri, 2400);
    const clip = await archive.importVideo(project, video);
    const reading = archive.list(project);
    retire();
    await expect(reading).rejects.toThrow();
    expect(archive.uri(clip.id)).toBeNull();
    await expect(archive.update(clip.id, { outcome: 'send' })).rejects.toThrow();
    expect(files.size).toBe(1);
    await archive.close();
  });
});

import { planRemoval, removeConfirmed } from '../cleanup';
it('keeps sends and chosen clips and refuses a stale deletion plan', async () => {
  const { archive, catalog } = await phone();
  const clips = [];
  for (const number of [1, 2, 3, 4]) {
    files.set(video.uri, 2400);
    clips.push(await archive.importVideo(project, { ...video, outcome: number === 1 ? 'send' : 'try' }));
  }
  await catalog.db.runAsync('UPDATE clips SET synced=revision WHERE id=?', [clips[3].id]);
  const plan = await planRemoval(archive, clips.slice(0, 2), true, clips);
  expect(plan.map((clip) => clip.id)).toEqual([clips[2].id]);
  await archive.update(clips[2].id, { outcome: 'send' });
  await expect(removeConfirmed(archive, plan)).rejects.toThrow();
  expect(files.size).toBe(4);
  await removeConfirmed(archive, await planRemoval(archive, [clips[1]], false));
  expect(files.size).toBe(3);
  expect(await archive.list(project)).toHaveLength(3);
  await archive.close();
});

it('rolls a batch attachment back if a single clip disappeared', async () => {
  const { archive } = await phone();
  files.set(video.uri, 2400);
  const clip = await archive.importVideo(project, video);
  await expect(archive.attach([clip.id, fixture().id], 'tick', 'other-session')).rejects.toThrow();
  expect(await archive.list(project)).toMatchObject([{ tickUuid: null, sessionId: 'session' }]);
  await archive.attach([clip.id], 'tick', null);
  expect(await archive.list({ ...project, tickUuid: 'tick' })).toMatchObject([{ sessionId: null }]);
  await archive.close();
});

it('reclaims only incomplete scratch copies and leaves the rest accessible', async () => {
  const { archive, catalog } = await phone();
  files.set(video.uri, 2400);
  await archive.importVideo(project, video);
  const partial = fixture();
  await catalog.stage(partial);
  files.set('private/' + partial.id + '.copy', 100);
  await archive.recover();
  expect(files.size).toBe(1);
  expect(await archive.list(project)).toHaveLength(1);
  await archive.close();
});

describe('cleanup within the loaded list', () => {
  it('never deletes tries in another tick, filter, unloaded page or later import', async () => {
    const { archive } = await phone();
    const save = async (recordedAt: number, angle = 40, tickUuid = 'today', outcome: 'send' | 'try' = 'try') => {
      files.set(video.uri, 2400);
      return archive.importVideo({ ...project, angle, tickUuid }, { ...video, recordedAt, outcome });
    };
    const send = await save(100, 40, 'today', 'send');
    const visibleTry = await save(90);
    const nextPage = await save(80);
    const earlier = await save(20);
    const otherAngle = await save(110, 50);
    const otherLog = await save(120, 40, 'other');
    const displayed = await archive.list({ ...project, tickUuid: 'today', from: 70, limit: 2 });
    expect(displayed.map((clip) => clip.id)).toEqual([send.id, visibleTry.id]);
    const late = await save(130);
    const plan = await planRemoval(archive, [send], true, displayed);
    expect(plan.map((clip) => clip.id)).toEqual([visibleTry.id]);
    await removeConfirmed(archive, plan);
    expect(archive.uri(visibleTry.id)).toBeNull();
    for (const clip of [send, nextPage, earlier, otherAngle, otherLog, late]) {
      expect(archive.uri(clip.id)).toBeTruthy();
    }
    await archive.close();
  });

  it('requires a displayed local send and rejects a stale or missing send before deletion', async () => {
    const { archive } = await phone();
    files.set(video.uri, 2400);
    const send = await archive.importVideo(project, { ...video, outcome: 'send' });
    files.set(video.uri, 2400);
    const attempt = await archive.importVideo(project, video);
    const displayed = [send, attempt];
    expect(await planRemoval(archive, [send], true, [attempt])).toEqual([]);
    const unavailable = { ...send, local: false };
    expect(await planRemoval(archive, [unavailable], true, [unavailable, attempt])).toEqual([]);
    const plan = await planRemoval(archive, [send], true, displayed);
    expect(plan).toHaveLength(1);
    files.delete(archive.movie(send.id).uri);
    expect(await planRemoval(archive, [send], true, displayed)).toEqual([]);
    await expect(removeConfirmed(archive, plan)).rejects.toThrow();
    expect(archive.uri(attempt.id)).toBeTruthy();
    files.set(archive.movie(send.id).uri, 2400);
    await archive.update(send.id, { outcome: 'try' });
    await expect(removeConfirmed(archive, plan)).rejects.toThrow();
    expect(archive.uri(attempt.id)).toBeTruthy();
    await archive.close();
  });

  it('rejects a stale last row before removing earlier rows', async () => {
    const { archive } = await phone();
    for (let index = 0; index < 3; index++) {
      files.set(video.uri, 2400);
      await archive.importVideo(project, video);
    }
    const selected = await archive.list(project);
    const plan = await planRemoval(archive, selected, false);
    expect(plan).toHaveLength(3);
    await archive.update(plan[2].id, { outcome: 'send' });
    await expect(removeConfirmed(archive, plan)).rejects.toThrow();
    expect(files.size).toBe(3);
    await archive.close();
  });
});
