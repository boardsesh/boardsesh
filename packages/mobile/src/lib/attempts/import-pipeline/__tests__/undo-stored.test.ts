import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aPhone, copies, filmed, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import type { AttemptStorage } from '../../../../../modules/attempt-storage/src';
import { files } from '../../__tests__/linked-archive';
import { stopImport } from '../../import-job';
import { manifestName, movieName } from '../../manifests';
import { PersonalSync } from '../../personal-sync';
import { pushBridge } from '../bridge';

// Undo with a personal storage connected, which gets every filed video moments after it was filed.

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

/** One filed attempt, a copy, that went up to their storage since. */
async function stored() {
  const world = await aPhone();
  const folder = new Set<string>();
  const provider: AttemptStorage = {
    directory: async () => '/phone',
    checksum: async (_key, uri) => `sum-${files.get(uri)}`,
    connect: async () => true,
    disconnect: async () => {},
    list: async () => [...folder],
    get: () => Promise.reject(new Error('Missing')),
    put: async (_key, name) => void folder.add(name),
    remove: vi.fn(async (_key: string, name: string) => void folder.delete(name)),
  };
  const sync = new PersonalSync(world.archive, provider);
  sync.enabled = true;
  world.archive.sync = sync;
  world.app.ticks = [tick()];
  const { intake, land } = copies(1);
  await world.pipeline.start(picks(intake));
  await land(0);
  const [{ id }] = world.saved();
  await world.catalog.db.runAsync('UPDATE clips SET digest=?,synced=revision WHERE id=?', [
    await provider.checksum('', world.archive.movie(id).uri),
    id,
  ]);
  const { revision } = (await world.catalog.find(id)) ?? {};
  folder.add(movieName(id)).add(manifestName(id, revision ?? 0));
  vi.spyOn(sync as unknown as { readManifest: () => Promise<unknown> }, 'readManifest').mockImplementation(
    async () => ({ digest: (await world.catalog.find(id))?.digest }),
  );
  const isKeptOut = async () => (await world.catalog.setting('exclude:' + id)) !== undefined;
  const ofVideo = () => [...folder].filter((name) => name.startsWith(id));
  return { world, sync, provider, id, ofVideo, isKeptOut };
}

describe('undo of a video that their storage has', () => {
  it('takes the copy out, puts the video back, and lets it in again once it is saved', async () => {
    const { world, id, ofVideo, isKeptOut } = await stored();
    expect(ofVideo()).toHaveLength(2);
    expect((await world.pipeline.filedForYou())[0].refusal).toBeNull();
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
    await settle();
    expect(ofVideo()).toEqual([]);
    expect(world.saved()).toEqual([]);
    expect(await world.archive.reviewClips()).toMatchObject([{ id, isPutBack: true }]);
    expect(world.archive.movie(id).exists).toBe(true);
    expect(await isKeptOut()).toBe(false);
  });

  it('says no when the storage refuses, and leaves the video to be stored', async () => {
    const { world, provider, id, isKeptOut } = await stored();
    vi.mocked(provider.remove).mockRejectedValue(new Error('offline'));
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'stored' });
    expect(world.saved()).toHaveLength(1);
    expect(await isKeptOut()).toBe(false);
  });

  it('says no while it is posted or edited, without touching the storage', async () => {
    const { world, provider, id, ofVideo } = await stored();
    world.app.posting.add(id);
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'posting' });
    world.app.posting.clear();
    await world.archive.update(id, { startMs: 1000, coverMs: 1000 });
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'edited' });
    expect([ofVideo().length, vi.mocked(provider.remove).mock.calls]).toEqual([2, []]);
  });

  it('says no when only the storage has it, or when it is not connected', async () => {
    const { world, sync, id } = await stored();
    sync.enabled = false;
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'stored' });
    sync.enabled = true;
    await world.catalog.setState(id, 'remote');
    expect((await world.pipeline.filedForYou())[0].refusal).toBe('stored');
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'stored' });
  });
});
