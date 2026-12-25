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
