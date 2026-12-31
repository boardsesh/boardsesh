// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { testCatalog } from '../../../../lib/attempts/__tests__/fixtures';
import { Archive } from '../../../../lib/attempts/archive';
import { PersonalSync } from '../../../../lib/attempts/personal-sync';
import type { Attempt } from '../../../../lib/attempts/types';
import { usePersonalCopies } from '../../../attempts/use-personal-copies';
import { usePersonalTrouble } from '../personal-status';
import { usePersonalStorage } from '../use-personal-storage';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../../lib/local-user-id', () => ({}));
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => confirm }));

function phone() {
  const sync = {
    status: 'off',
    enabled: false,
    connect: vi.fn(),
    retry: vi.fn(),
    disconnect: vi.fn(),
    evict: vi.fn(),
    removeRemote: vi.fn(),
  };
  const archive = { sync, current: vi.fn(() => true), download: vi.fn() };
  return { sync, archive: archive as unknown as Archive, current: archive.current, download: archive.download };
}

function disconnect(view: { result: { current: ReturnType<typeof usePersonalStorage> } }) {
  return act(async () => {
    const row = view.result.current?.rows.find(({ key }) => key === 'disconnect');
    if (row?.kind !== 'button' || row.disabled) {
      throw new Error('Disconnect button unavailable');
    }
    return row.onPress();
  });
}

beforeEach(() => {
  confirm.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe('Personal sync consent', () => {
  it('does nothing on load, cancellation or stale confirmation', async () => {
    const { sync, archive, current } = phone();
    const view = renderHook(() => usePersonalStorage(archive, 0));
    expect(sync.connect).not.toHaveBeenCalled();
    const connect = view.result.current?.rows.find(({ key }) => key === 'connect');
    if (connect?.kind !== 'button') {
      throw new Error('Connect button missing');
    }
    confirm.mockResolvedValueOnce(false);
    await act(async () => connect.onPress());
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'personal.consent\n\npersonal.folder' }));
    expect(sync.connect).not.toHaveBeenCalled();
    confirm.mockImplementationOnce(async () => {
      current.mockReturnValue(false);
      return true;
    });
    await act(async () => connect.onPress());
    expect(sync.connect).not.toHaveBeenCalled();
    current.mockReturnValue(true);
    await act(async () => connect.onPress());
    expect(sync.connect).toHaveBeenCalledOnce();
  });

  it.each(['connect', 'retry'] as const)('allows disconnect to preempt %s and ignores late errors', async (key) => {
    const { archive, sync } = phone();
    sync.enabled = key === 'retry';
    const view = renderHook(() => usePersonalStorage(archive, 0));
    const press = (button: string) => {
      const row = view.result.current?.rows.find((entry) => entry.key === button);
      if (row?.kind !== 'button' || row.disabled) {
        throw new Error('Expected an available action');
      }
      return row.onPress();
    };
    let fail!: () => void;
    sync[key].mockImplementation(() => {
      sync.status = 'active';
      return new Promise<void>((_, reject) => {
        fail = () => reject(new Error('Transfer retired'));
      });
    });
    sync.disconnect.mockImplementation(async () => {
      sync.enabled = false;
      sync.status = 'off';
    });
    let transfer: void | Promise<void>;
    await act(async () => {
      transfer = press(key);
    });
    view.rerender();
    await act(async () => press('disconnect'));
    expect(sync.disconnect).toHaveBeenCalledOnce();
    await act(async () => {
      fail();
      await transfer;
    });
    expect(view.result.current?.rows[0]).toMatchObject({ body: 'video:personal.off' });
  });

  it('explains revoked access and offers recovery without reconnecting automatically', () => {
    const { archive, sync } = phone();
    sync.status = 'permission';
    sync.enabled = true;
    const view = renderHook(() => usePersonalStorage(archive, 20_000_000));
    expect(view.result.current?.rows).toMatchObject([
      { body: 'video:personal.permission' },
      { value: '20 MB' },
      { key: 'retry' },
      { label: 'personal.reconnect' },
      { key: 'disconnect' },
    ]);
    expect(sync.connect).not.toHaveBeenCalled();
  });

  it.each(['active', 'pending', 'current'] as const)(
    'lets me finish disconnecting when saving consent failed during %s sync',
    async (status) => {
      const { db, catalog } = await testCatalog();
      const archive = new Archive(
        'me',
        'owner',
        'private',
        catalog,
        () => true,
        async () => db.close(),
      );
      onTestFinished(() => archive.close());
      const provider = {
        connect: vi.fn(),
        disconnect: vi.fn(),
        directory: vi.fn(),
        checksum: vi.fn(),
        list: vi.fn(),
        put: vi.fn(),
        get: vi.fn(),
        remove: vi.fn(),
      };
      const sync = new PersonalSync(archive, provider);
      archive.sync = sync;
      db.exec("INSERT INTO preferences VALUES('sync','yes')");
      await sync.start();
      sync.status = status;
      vi.spyOn(catalog.db, 'runAsync').mockRejectedValueOnce(new Error('locked'));

      const videos = renderHook(() => usePersonalTrouble(archive));
      const open = () => renderHook(() => usePersonalStorage(archive, 0));
      const storage = open();
      await disconnect(storage);
      expect(sync.enabled).toBe(false);
      expect(await catalog.setting('sync')).toBe('yes');
      expect(provider.disconnect).not.toHaveBeenCalled();
      expect(videos.result.current).toBe('failed');
      expect(storage.result.current?.rows[0]).toMatchObject({ body: 'video:personal.failed' });

      storage.unmount();
      const reopened = open();
      confirm.mockResolvedValueOnce(false);
      await disconnect(reopened);
      expect(await catalog.setting('sync')).toBe('yes');
      expect(videos.result.current).toBe('failed');
      await disconnect(reopened);
      expect(await catalog.setting('sync')).toBe('no');
      expect(provider.disconnect).toHaveBeenCalledExactlyOnceWith('owner');
      expect(provider.connect).not.toHaveBeenCalled();
      expect(reopened.result.current?.rows.map(({ key }) => key)).toEqual(['status', 'connect']);
      expect(videos.result.current).toBeNull();
    },
  );

  it('keeps a failed action in sight on every page, until the next one starts', async () => {
    const { archive, sync } = phone();
    Object.assign(sync, { enabled: true, status: 'current' });
    const firstPage = renderHook(() => usePersonalTrouble(archive));
    const open = () => renderHook(() => usePersonalStorage(archive, 0));
    expect(firstPage.result.current).toBeNull();
    sync.disconnect.mockRejectedValueOnce(new Error('locked'));
    const visit = open();
    await disconnect(visit);
    expect(visit.result.current?.rows[0]).toMatchObject({ body: 'video:personal.failed' });
    expect(firstPage.result.current).toBe('failed');
    visit.unmount();
    const next = open();
    expect(next.result.current?.rows[0]).toMatchObject({ body: 'video:personal.failed' });
    confirm.mockResolvedValueOnce(false);
    await disconnect(next);
    expect(firstPage.result.current).toBe('failed');
    await disconnect(next);
    expect(next.result.current?.rows[0]).toMatchObject({ body: 'video:personal.current' });
    expect(firstPage.result.current).toBeNull();
    // Never the trouble of somebody else.
    expect(renderHook(() => usePersonalTrouble(phone().archive)).result.current).toBeNull();
  });

  it('requires provider verification for eviction and distinguishes both destinations', async () => {
    const { archive, sync } = phone();
    sync.enabled = true;
    const done = vi.fn();
    const run = async (work: () => Promise<void>) => work();
    const { result } = renderHook(() => usePersonalCopies({ archive, run, done }));
    const clip = { id: 'one', cloud: true, local: true } as Attempt;
    confirm.mockResolvedValueOnce(false);
    await act(async () => result.current.evict(clip));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'personal.evictBody personal.verify', destructive: true }),
    );
    expect(sync.evict).not.toHaveBeenCalled();
    await act(async () => result.current.removeRemote(clip));
    expect(sync.removeRemote).toHaveBeenCalledWith('one');
    expect(done).toHaveBeenCalledOnce();
  });

  it.each(['somebody else signed in', 'the storage was disconnected', 'it is another storage'])(
    'deletes no copy when %s before they said yes',
    async (happens) => {
      const { sync, archive, current } = phone();
      sync.enabled = true;
      const { result } = renderHook(() =>
        usePersonalCopies({ archive, run: async (work) => work(), done: () => undefined }),
      );
      const clip = { id: 'one', cloud: true, local: true } as Attempt;
      for (const drop of [result.current.evict, result.current.removeRemote]) {
        confirm.mockImplementationOnce(async () => {
          if (happens === 'somebody else signed in') {
            current.mockReturnValue(false);
          } else if (happens === 'the storage was disconnected') {
            sync.enabled = false;
          } else {
            Object.assign(archive, { sync: { ...sync } });
          }
          return true;
        });
        await act(async () => drop(clip));
        current.mockReturnValue(true);
        sync.enabled = true;
        Object.assign(archive, { sync });
      }
      expect(confirm).toHaveBeenCalledTimes(2);
      expect([sync.evict.mock.calls, sync.removeRemote.mock.calls]).toEqual([[], []]);
    },
  );
});
