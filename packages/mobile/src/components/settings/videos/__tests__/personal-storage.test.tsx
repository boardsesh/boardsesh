// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';
import type { Attempt } from '../../../../lib/attempts/types';
import { ManageAttempts } from '../../../attempts/ManageAttempts';
import { usePersonalStorage } from '../use-personal-storage';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../../../../lib/attempts/copies', () => ({}));
vi.mock('../../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => confirm }));
vi.mock('../../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));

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
    expect(view.result.current?.rows[0]).toMatchObject({ body: 'personal.off' });
  });

  it('explains revoked access and offers recovery without reconnecting automatically', () => {
    const { archive, sync } = phone();
    sync.status = 'permission';
    sync.enabled = true;
    const view = renderHook(() => usePersonalStorage(archive, 20_000_000));
    expect(view.result.current?.rows).toMatchObject([
      { body: 'personal.permission' },
      { value: '20 MB' },
      { key: 'retry' },
      { label: 'personal.reconnect' },
      { key: 'disconnect' },
    ]);
    expect(sync.connect).not.toHaveBeenCalled();
  });

  it('requires provider verification for eviction and distinguishes both destinations', async () => {
    const { archive, sync, download } = phone();
    sync.enabled = true;
    const clear = vi.fn();
    const run = async (work: () => Promise<void>) => work();
    const renderClip = (local: boolean, canEvict: boolean) => (
      <ManageAttempts
        displayed={[]}
        selected={[{ id: 'one', cloud: true, local, canEvict } as Attempt]}
        archive={archive}
        clear={clear}
        run={run}
        tell={vi.fn()}
        begin={vi.fn()}
      />
    );
    const view = render(renderClip(false, false));
    expect(screen.queryByText('personal.remove')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText('personal.pin'));
    });
    expect(download).toHaveBeenCalledWith('one');
    view.rerender(renderClip(true, false));
    expect(screen.queryByText('personal.evict')).toBeNull();
    view.rerender(renderClip(true, true));
    confirm.mockResolvedValueOnce(false);
    await act(async () => {
      fireEvent.click(screen.getByText('personal.evict'));
    });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'personal.evictBody personal.verify', destructive: true }),
    );
    expect(sync.evict).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByText('personal.remove'));
    });
    expect(sync.removeRemote).toHaveBeenCalledWith('one');
    expect(clear).toHaveBeenCalledTimes(2);
  });
});

it('offers cleanup only with a visible local send and unselected device-only attempts', () => {
  const { archive } = phone();
  const sent = { id: 'send', outcome: 'send', local: true } as Attempt;
  const attempt = { id: 'try', outcome: 'try', local: true } as Attempt;
  const show = (displayed: Attempt[]) => (
    <ManageAttempts
      displayed={displayed}
      selected={[sent]}
      archive={archive}
      run={vi.fn()}
      tell={vi.fn()}
      begin={vi.fn()}
      clear={vi.fn()}
    />
  );
  const view = render(show([sent, attempt]));
  expect(screen.getByText('storage.keepSelected')).toBeTruthy();
  view.rerender(show([sent]));
  expect(screen.queryByText('storage.keepSelected')).toBeNull();
  view.rerender(show([sent, { ...attempt, cloud: true }]));
  expect(screen.queryByText('storage.keepSelected')).toBeNull();
  view.rerender(show([{ ...sent, local: false }, attempt]));
  expect(screen.queryByText('storage.keepSelected')).toBeNull();
});
