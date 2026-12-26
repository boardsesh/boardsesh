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
import { moveAttempts } from '../move-attempts';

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

describe('videos saved under the wrong climb', () => {
  const other = { ...project, climbUuid: 'other', climbName: 'Next door', angle: 45, tickUuid: 'log', sessionId: null };

  async function saved() {
    const { archive, catalog } = await phone();
    const [one, two, there] = [
      fixture({ attemptNumber: 1 }),
      fixture({ attemptNumber: 2, outcome: 'send', coverMs: 900 }),
      fixture({ climbUuid: 'other', attemptNumber: 1 }),
    ];
    for (const clip of [one, two, there]) {
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
    }
    return { archive, catalog, one, two, there };
  }

  it('numbers them after what the new climb has and keeps everything else about each video', async () => {
    const { archive, catalog, one, two, there } = await saved();
    // What the chooser hands over can be another video with its climb inside.
    await moveAttempts(archive, [one.id, two.id], { ...there, ...other, id: there.id } as typeof other);
    const moved = await catalog.byIds([one.id, two.id]);
    expect(moved.find(({ id }) => id === one.id)).toMatchObject({ ...one, ...other, attemptNumber: 2 });
    expect(moved.find(({ id }) => id === two.id)).toMatchObject({ ...two, ...other, attemptNumber: 3 });
    expect((await catalog.byIds([there.id]))[0]).toMatchObject(there);
  });

  it('keeps the number when only the angle or the log changes', async () => {
    const { archive, catalog, two } = await saved();
    await moveAttempts(archive, [two.id], { ...project, angle: 50 });
    expect((await catalog.byIds([two.id]))[0]).toMatchObject({ angle: 50, attemptNumber: 2 });
  });

  it('moves none of them when one was posted', async () => {
    const { archive, catalog, one, two } = await saved();
    await archive.update(two.id, { postId: 'post' });
    await expect(moveAttempts(archive, [one.id, two.id], other)).rejects.toThrow();
    expect((await catalog.byIds([one.id]))[0]).toMatchObject(one);
  });

  it('moves one whose post is gone, and forgets that it was posted', async () => {
    const { archive, catalog, one, two } = await saved();
    await archive.update(two.id, { postId: 'post' });
    await moveAttempts(archive, [one.id, two.id], other, (postId) => postId === 'post');
    expect((await catalog.byIds([two.id]))[0]).toMatchObject({ ...other, postId: null });
  });

  it('refuses a log that is not saved yet', async () => {
    const { archive, one } = await saved();
    expect(() => moveAttempts(archive, [one.id], { ...other, tickUuid: 'temp-1' })).toThrow();
  });
});
