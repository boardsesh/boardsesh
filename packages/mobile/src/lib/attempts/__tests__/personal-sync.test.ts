import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptStorage } from '../../../../modules/attempt-storage/src';
import { testCatalog, fixture, project } from './fixtures';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get size() {
      return disk.get(this.uri)?.length ?? 0;
    }
    get exists() {
      return disk.has(this.uri);
    }
    async move(destination: { uri: string }) {
      disk.set(destination.uri, await this.text());
      disk.delete(this.uri);
      this.uri = destination.uri;
    }
    async text() {
      return disk.get(this.uri) ?? '';
    }
    async write(content: string) {
      disk.set(this.uri, content);
    }
    delete() {
      disk.delete(this.uri);
    }
  },
  Paths: { availableDiskSpace: 1e9 },
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: null }));
import { Archive } from '../archive';
import { moveAttempts } from '../move-attempts';
import { PersonalSync } from '../personal-sync';
import { planRemoval, removeConfirmed } from '../cleanup';
import { parseManifest, manifestName, movieName } from '../manifests';

const remote = new Map<string, string>();
const recordings = () => [...remote.keys()].filter((name) => !name.endsWith('.0.json'));
function provider(): AttemptStorage {
  return {
    directory: async () => '/phone',
    checksum: async (_, uri) =>
      createHash('sha256')
        .update(disk.get(uri) ?? '')
        .digest('hex'),
    connect: async () => true,
    disconnect: async () => {},
    list: async () => Array.from(remote.keys()),
    get: async (_, name, uri) => {
      const doc = remote.get(name);
      if (!doc) {
        throw new Error('Missing');
      }
      disk.set(uri, doc);
    },
    put: async (_, name, uri) => {
      remote.set(name, disk.get(uri) ?? '');
    },
    remove: async (_, name) => {
      remote.delete(name);
    },
  };
}

const video = 'original video';
const clip = fixture({ tickUuid: 'offline', bytes: video.length });
async function phone(root = 'device', storage = provider()) {
  const { catalog, db } = await testCatalog();
  const archive = new Archive(
    'me',
    'owner',
    root,
    catalog,
    () => true,
    async () => db.close(),
  );
  const sync = new PersonalSync(archive, storage);
  archive.sync = sync;
  if (root === 'device') {
    disk.set(archive.movie(clip.id).uri, video);
    await catalog.stage(clip);
    await catalog.setState(clip.id, 'ready');
  }
  return { sync, archive, catalog };
}
beforeEach(() => {
  disk.clear();
  remote.clear();
});

describe('Foreground personal storage', () => {
  it('does nothing without consent and restores a cloud-only tick onto another phone', async () => {
    const first = await phone();
    await first.sync.start();
    await first.sync.retry();
    expect(remote.size).toBe(0);
    await first.sync.connect();
    expect(first.sync.status).toBe('current');
    expect(recordings()).toHaveLength(2);
    const second = await phone('replacement');
    await second.sync.connect();
    const query = { ...project, tickUuid: 'offline' };
    expect(await second.archive.list(query)).toMatchObject([{ local: false, cloud: true, id: clip.id }]);
    const uri = await second.archive.download(clip.id);
    expect(disk.get(uri)).toBe(video);
    await second.sync.evict(clip.id);
    expect(second.archive.uri(clip.id)).toBeNull();
    await second.archive.download(clip.id);
    await second.sync.removeRemote(clip.id);
    await second.sync.retry();
    expect(recordings()).toHaveLength(0);
    expect(disk.get(uri)).toBe(video);
    await first.archive.close();
    await second.archive.close();
  });

  it('does not evict a corrupt, missing, outdated or disconnected copy', async () => {
    const { sync, archive } = await phone();
    await sync.connect();
    remote.set(movieName(clip.id), 'wrong   video!');
    await expect(sync.evict(clip.id)).rejects.toThrow();
    remote.delete(movieName(clip.id));
    await expect(sync.evict(clip.id)).rejects.toThrow();
    remote.set(movieName(clip.id), video);
    await archive.update(clip.id, { outcome: 'send' });
    await expect(sync.evict(clip.id)).rejects.toThrow();
    await sync.disconnect();
    await expect(sync.evict(clip.id)).rejects.toThrow();
    expect(archive.uri(clip.id)).toBeTruthy();
    await archive.close();
  });

  it('can retry a quota failure after the movie but before its manifest', async () => {
    const storage = provider();
    const put = storage.put.bind(storage);
    storage.put = async (owner, name, uri) => {
      if (name.endsWith('.json') && !name.endsWith('.0.json')) {
        throw Object.assign(new Error('Full'), { code: 'ERR_NO_SPACE' });
      }
      await put(owner, name, uri);
    };
    const { archive, sync } = await phone('device', storage);
    await sync.connect();
    expect(sync.status).toBe('space');
    expect(archive.uri(clip.id)).toBeTruthy();
    expect(recordings()).toHaveLength(1);
    storage.put = put;
    await sync.retry();
    expect(sync.status).toBe('current');
    expect(recordings()).toHaveLength(2);
    await archive.close();
  });

  it.each([true, false])(
    'can cancel after quota failure, even when the movie was never written (%s)',
    async (beforeMovie) => {
      const storage = provider();
      const put = storage.put.bind(storage);
      storage.put = async (owner, name, uri) => {
        if (!name.endsWith('.0.json') && (beforeMovie || name.endsWith('.json'))) {
          throw Object.assign(new Error('Full'), { code: 'ERR_NO_SPACE' });
        }
        await put(owner, name, uri);
      };
      const { archive, sync } = await phone('device', storage);
      await sync.connect();
      const selected = await archive.list({ ...project, tickUuid: undefined });
      expect(selected).toMatchObject([{ local: true, cloud: false, transferPending: true }]);
      expect(await planRemoval(archive, selected, false)).toEqual([]);
      await sync.removeRemote(clip.id);
      storage.put = put;
      await sync.retry();
      expect(recordings()).toHaveLength(0);
      expect(disk.get(archive.movie(clip.id).uri)).toBe(video);
      expect(await planRemoval(archive, await archive.list({ ...project, tickUuid: undefined }), false)).toHaveLength(
        1,
      );
      await archive.close();
    },
  );

  it('marks truncated movies unavailable without starving subsequent transfers', async () => {
    const { archive, sync, catalog } = await phone();
    disk.set(archive.movie(clip.id).uri, 'short');
    const next = fixture({ bytes: video.length });
    await catalog.stage(next);
    await catalog.setState(next.id, 'ready');
    disk.set(archive.movie(next.id).uri, video);
    await sync.connect();
    expect(sync.status).toBe('unavailable');
    expect(archive.uri(clip.id)).toBeNull();
    expect((await catalog.find(clip.id))?.state).toBe('missing');
    expect(remote.has(movieName(clip.id))).toBe(false);
    expect(remote.get(movieName(next.id))).toBe(video);
    await archive.close();
  });

  it('repairs a truncated movie after restart only from a verified provider copy', async () => {
    const { archive, sync, catalog } = await phone();
    await sync.connect();
    const uri = archive.movie(clip.id).uri;
    disk.set(uri, 'short');
    const restarted = new Archive(
      'me',
      'owner',
      'device',
      catalog,
      () => true,
      async () => {},
    );
    const restore = new PersonalSync(restarted, provider());
    restarted.sync = restore;
    await restarted.recover();
    await restore.start();
    expect(restarted.uri(clip.id)).toBeNull();
    expect(await restarted.list({ ...project, tickUuid: clip.tickUuid })).toMatchObject([
      { local: false, cloud: true },
    ]);
    remote.set(movieName(clip.id), 'wrong   video!');
    await expect(restarted.download(clip.id)).rejects.toThrow();
    expect(disk.get(uri)).toBe('short');
    remote.set(movieName(clip.id), video);
    expect(await restarted.download(clip.id)).toBe(uri);
    expect(disk.get(uri)).toBe(video);
    expect(disk.has('device/' + clip.id + '.repair')).toBe(false);
    expect(restarted.uri(clip.id)).toBe(uri);
    disk.set(uri, 'short again');
    expect(await restarted.download(clip.id)).toBe(uri);
    await restore.evict(clip.id);
    expect([...disk.keys()].filter((path) => path.startsWith('device/'))).toEqual([]);
    await restarted.close();
    await archive.close();
  });

  it('retires a repair backup when an interrupted install is rediscovered or explicitly removed', async () => {
    const { archive, catalog } = await phone();
    const backup = 'device/' + clip.id + '.repair';
    disk.set(backup, 'short');
    await catalog.setState(clip.id, 'missing');
    await archive.recover();
    expect(disk.has(backup)).toBe(true);
    const selected = await archive.list({ ...project, tickUuid: clip.tickUuid });
    expect(disk.has(backup)).toBe(false);
    disk.set(backup, 'short');
    await removeConfirmed(archive, await planRemoval(archive, selected, false));
    expect(disk.has(backup)).toBe(false);
    await archive.close();
  });

  it('can detach a missing cloud copy after another phone removed it from the same folder', async () => {
    const first = await phone();
    await first.sync.connect();
    const second = await phone('second');
    await second.sync.connect();
    const uri = await second.archive.download(clip.id);
    await first.sync.removeRemote(clip.id);
    await second.sync.retry();
    expect(second.sync.status).toBe('unavailable');
    await second.sync.removeRemote(clip.id);
    await second.sync.retry();
    expect(second.sync.status).toBe('current');
    expect(disk.get(uri)).toBe(video);
    expect(recordings()).toHaveLength(0);
    expect(await second.archive.list({ ...project, tickUuid: clip.tickUuid })).toMatchObject([
      { cloud: false, local: true },
    ]);
    await first.archive.close();
    await second.archive.close();
  });

  async function interruptedUpgrade(movieWritten: boolean, storage = provider()) {
    const phoneState = await phone();
    const { sync, archive, catalog } = phoneState;
    await sync.connect();
    sync.stop();
    // Older clients reserved a digest before the first put, with no folder marker.
    await catalog.db.runAsync("DELETE FROM preferences WHERE key='personal-folder'", []);
    await catalog.db.runAsync('UPDATE clips SET synced=NULL WHERE id=?', [clip.id]);
    remote.clear();
    if (movieWritten) {
      remote.set(movieName(clip.id), video);
    }
    const migrated = new PersonalSync(archive, storage);
    archive.sync = migrated;
    await migrated.start();
    return { archive, catalog, migrated };
  }

  it.each([false, true])('resumes an older partial under the retained grant (movie present %s)', async (written) => {
    const { archive, catalog, migrated } = await interruptedUpgrade(written);
    await migrated.retry();
    expect(migrated.status).toBe('current');
    expect(remote.has((await catalog.setting('personal-folder'))!)).toBe(true);
    expect(remote.get(movieName(clip.id))).toBe(video);
    expect((await catalog.find(clip.id))?.synced).toBeTruthy();
    await archive.close();
  });

  it.each([false, true])('can cancel an older upload at full quota (movie present %s)', async (written) => {
    const storage = provider();
    storage.put = vi.fn().mockRejectedValue(Object.assign(new Error('Full'), { code: 'ERR_NO_SPACE' }));
    const { archive, catalog, migrated } = await interruptedUpgrade(written, storage);
    await migrated.removeRemote(clip.id);
    expect(storage.put).not.toHaveBeenCalled();
    expect(recordings()).toEqual([]);
    expect(await catalog.find(clip.id)).toMatchObject({ digest: null, synced: null });
    expect(disk.get(archive.movie(clip.id).uri)).toBe(video);
    await archive.close();
  });

  it('preserves a reserved digest and remote movie when local bytes changed at equal size', async () => {
    const { archive, catalog, migrated } = await interruptedUpgrade(true);
    const original = await catalog.find(clip.id);
    disk.set(archive.movie(clip.id).uri, 'x'.repeat(video.length));
    const next = fixture({ bytes: video.length });
    disk.set(archive.movie(next.id).uri, video);
    await catalog.stage(next);
    await catalog.setState(next.id, 'ready');
    await migrated.retry();
    expect(migrated.status).toBe('unavailable');
    expect(remote.get(movieName(next.id))).toBe(video);
    expect((await catalog.find(next.id))?.synced).toBeTruthy();
    expect(await catalog.find(clip.id)).toEqual(original);
    await expect(migrated.removeRemote(clip.id)).rejects.toThrow();
    expect(remote.get(movieName(clip.id))).toBe(video);
    await archive.close();
  });

  it('rejects a fresh grant without evidence and verifies a pending movie before reconnecting', async () => {
    const { archive, catalog, migrated } = await interruptedUpgrade(false);
    await migrated.disconnect();
    const original = await catalog.find(clip.id);
    await migrated.connect();
    expect(migrated.enabled).toBe(false);
    expect(remote.size).toBe(0);
    remote.set(movieName(clip.id), 'x'.repeat(video.length));
    await migrated.connect();
    expect(migrated.enabled).toBe(false);
    expect(remote.size).toBe(1);
    expect(await catalog.find(clip.id)).toEqual(original);
    remote.set(movieName(clip.id), video);
    await migrated.connect();
    expect(migrated.status).toBe('current');
    expect(recordings()).toHaveLength(2);
    expect(disk.size).toBe(1);
    await archive.close();
  });

  it('requires all completed associations but tolerates an unwritten reservation', async () => {
    const { archive, catalog, migrated } = await interruptedUpgrade(false);
    await migrated.disconnect();
    const complete = fixture({ bytes: video.length });
    await catalog.stage(complete);
    await catalog.setState(complete.id, 'ready');
    const digest = (await catalog.find(clip.id))?.digest;
    if (!digest) {
      throw new Error('Expected a reserved upload');
    }
    await catalog.db.runAsync('UPDATE clips SET synced=revision,digest=? WHERE id=?', [digest, complete.id]);
    const revision = (await catalog.find(complete.id))!.revision;
    remote.set(movieName(complete.id), video);
    await migrated.connect();
    expect(migrated.enabled).toBe(false);
    expect(remote.has(movieName(clip.id))).toBe(false);
    remote.set(
      manifestName(complete.id, revision),
      JSON.stringify({ version: 1, owner: 'owner', clip: complete, revision, digest }),
    );
    await migrated.connect();
    expect(migrated.status).toBe('current');
    expect(remote.get(movieName(clip.id))).toBe(video);
    await archive.close();
  });

  it('rejects another folder while the original one still holds recordings', async () => {
    const { archive, sync } = await phone();
    await sync.connect();
    const original = new Map(remote);
    await sync.disconnect();
    remote.clear();
    await sync.connect();
    expect(sync.enabled).toBe(false);
    expect(sync.status).toBe('unavailable');
    await expect(sync.removeRemote(clip.id)).rejects.toThrow();
    expect(remote.size).toBe(0);
    expect(await archive.list({ ...project, tickUuid: clip.tickUuid })).toMatchObject([{ cloud: true }]);
    for (const [name, entry] of original) {
      remote.set(name, entry);
    }
    await sync.connect();
    expect(sync.status).toBe('current');
    await sync.removeRemote(clip.id);
    expect(recordings()).toHaveLength(0);
    await archive.close();
  });

  it('keeps an interrupted provider removal visible and blocks eviction until explicit retry', async () => {
    const storage = provider();
    const { archive, sync } = await phone('device', storage);
    await sync.connect();
    const remove = storage.remove.bind(storage);
    storage.remove = async (owner, name) => {
      if (name === movieName(clip.id)) {
        throw new Error('Lost permission');
      }
      return remove(owner, name);
    };
    await expect(sync.removeRemote(clip.id)).rejects.toThrow();
    expect(recordings()).toEqual([movieName(clip.id)]);
    sync.stop();
    const restarted = new PersonalSync(archive, storage);
    archive.sync = restarted;
    await restarted.start();
    await restarted.retry();
    expect(restarted.status).toBe('unavailable');
    expect(await archive.list({ ...project, tickUuid: clip.tickUuid })).toMatchObject([
      { cloud: false, local: true, transferPending: true },
    ]);
    expect(await archive.usage()).toMatchObject([{ reclaimable: 0 }]);
    await expect(restarted.evict(clip.id)).rejects.toThrow();
    expect(await planRemoval(archive, await archive.list({ ...project, tickUuid: clip.tickUuid }), false)).toEqual([]);
    storage.remove = remove;
    await restarted.removeRemote(clip.id);
    await restarted.retry();
    expect(restarted.status).toBe('current');
    expect(recordings()).toHaveLength(0);
    expect(archive.uri(clip.id)).toBeTruthy();
    await archive.close();
  });

  it('refuses foreign and malformed sidecars', () => {
    const manifest = { version: 1, owner: 'other', clip, revision: 1, digest: 'a'.repeat(64) };
    expect(() => parseManifest(JSON.stringify(manifest), 'owner', clip.id, 1)).toThrow();
    expect(() =>
      parseManifest(
        JSON.stringify({ ...manifest, owner: 'owner', clip: { ...clip, id: '../elsewhere' } }),
        'owner',
        clip.id,
        1,
      ),
    ).toThrow();
  });

  it('resumes an edit whose manifest was committed but not acknowledged', async () => {
    const { sync, archive, catalog } = await phone();
    await sync.connect();
    const prior = await catalog.find(clip.id);
    await archive.update(clip.id, { outcome: 'send' });
    await sync.retry();
    await catalog.db.runAsync('UPDATE clips SET synced=? WHERE id=?', [prior!.synced, clip.id]);
    await sync.retry();
    expect(sync.status).toBe('current');
    expect((await catalog.find(clip.id))?.synced).toBe((await catalog.find(clip.id))?.revision);
    expect(remote.has(manifestName(clip.id, prior!.revision))).toBe(true);
    await archive.close();
  });

  it('takes a corrected climb over from another phone', async () => {
    const [{ sync, archive }, other] = [await phone(), await phone('second')];
    await sync.connect();
    await other.sync.connect();
    await moveAttempts(archive, [clip.id], { ...clip, climbUuid: 'other', climbName: 'Next door' });
    await sync.retry();
    await other.sync.retry();
    expect(other.sync.status).toBe('current');
    expect((await other.catalog.byIds([clip.id]))[0]).toMatchObject({ climbUuid: 'other', climbName: 'Next door' });
  });

  it('prevents concurrent deletion during an upload and releases a stale picker grant', async () => {
    const storage = provider();
    const { archive, sync } = await phone('device', storage);
    const plan = await planRemoval(archive, [{ ...clip, local: true, cloud: false }], false);
    const put = storage.put.bind(storage);
    storage.put = async (owner, name, uri) => {
      if (name.endsWith('.0.json')) {
        return put(owner, name, uri);
      }
      await expect(removeConfirmed(archive, plan)).rejects.toThrow();
    };
    await sync.connect();
    expect(archive.uri(clip.id)).toBeTruthy();
    await sync.disconnect();
    const release = vi.fn(async () => {});
    storage.disconnect = release;
    storage.connect = async () => {
      await archive.close();
      return true;
    };
    await sync.connect();
    expect(release).toHaveBeenCalled();
  });
});
