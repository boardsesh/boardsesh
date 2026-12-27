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
it('removes only what was selected, and refuses a plan about a video that changed', async () => {
  const { archive } = await phone();
  const clips = [];
  for (const number of [1, 2, 3]) {
    files.set(video.uri, 2400);
    clips.push(await archive.importVideo(project, { ...video, outcome: number === 1 ? 'send' : 'try' }));
  }
  const plan = await planRemoval(archive, [clips[2]]);
  expect(plan.map((clip) => clip.id)).toEqual([clips[2].id]);
  await archive.update(clips[2].id, { outcome: 'send' });
  await expect(removeConfirmed(archive, plan)).rejects.toThrow();
  expect(files.size).toBe(3);
  await removeConfirmed(archive, await planRemoval(archive, [clips[1]]));
  expect(files.size).toBe(2);
  expect(await archive.list(project)).toHaveLength(2);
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

describe('cleanup of a selection', () => {
  it('takes videos of several climbs, and leaves out one with a provider or that changed since', async () => {
    const { archive, catalog } = await phone();
    const save = async (climbUuid: string) => {
      files.set(video.uri, 2400);
      return archive.importVideo({ ...project, climbUuid }, video);
    };
    const [one, other, synced, moved, late] = [
      await save('climb-1'),
      await save('climb-2'),
      await save('climb-2'),
      await save('climb-3'),
      await save('climb-1'),
    ];
    await catalog.db.runAsync('UPDATE clips SET synced=revision WHERE id=?', [synced.id]);
    await archive.update(moved.id, { outcome: 'send' });
    const plan = await planRemoval(archive, [one, other, synced, moved]);
    expect(plan.map(({ id }) => id).sort()).toEqual([one.id, other.id].sort());
    await removeConfirmed(archive, plan);
    expect([one, other].map(({ id }) => archive.uri(id))).toEqual([null, null]);
    for (const clip of [synced, moved, late]) {
      expect(archive.uri(clip.id)).toBeTruthy();
    }
    expect(await planRemoval(archive, [])).toEqual([]);
    await archive.close();
  });

  it('rejects a stale last row before removing earlier rows', async () => {
    const { archive } = await phone();
    for (let index = 0; index < 3; index++) {
      files.set(video.uri, 2400);
      await archive.importVideo(project, video);
    }
    const selected = await archive.list(project);
    const plan = await planRemoval(archive, selected);
    expect(plan).toHaveLength(3);
    await archive.update(plan[2].id, { outcome: 'send' });
    await expect(removeConfirmed(archive, plan)).rejects.toThrow();
    expect(files.size).toBe(3);
    await archive.close();
  });
});
