// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveRuntime } from '../ArchiveRuntime';
import { cloudDownloads } from '../cloud-downloads';
import { loginMark } from '../import-pipeline/login-mark';
import type { Archive } from '../use-archive';
import { fakeOpenings } from './fake-opening';
import { currentArchive } from '../use-archive';
import { notifyArchive } from '../changes';

const phone = vi.hoisted(() => ({
  generation: 0,
  authListeners: new Set<() => void>(),
  open: vi.fn(),
  foreground: vi.fn(),
  listeners: new Set<(state: string) => void>(),
  state: (state: string) => phone.listeners.forEach((listener) => listener(state)),
  close: vi.fn(),
  start: vi.fn(),
  follow: vi.fn(),
  unfollow: vi.fn(),
  remember: vi.fn(),
  fill: vi.fn(),
  stopFilling: vi.fn(),
  forget: vi.fn(),
  stop: vi.fn(),
  wake: vi.fn(),
  list: { changed: vi.fn(), save: vi.fn() },
  album: { changed: vi.fn(), sync: vi.fn() },
  send: vi.fn(),
  awake: vi.fn(),
  isLongTasksOn: false,
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: phone.awake }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  subscribeAuthCredentialGenerationChanges: (callback: () => void) => {
    phone.authListeners.add(callback);
    return () => phone.authListeners.delete(callback);
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, callback: (state: string) => void) => {
      phone.listeners.add(callback);
      return { remove: () => phone.listeners.delete(callback) };
    },
  },
}));
vi.mock('../../video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => phone.isLongTasksOn }));
vi.mock('../archive', () => ({ openArchive: phone.open }));
vi.mock('../fill-names', () => ({ fillNames: phone.fill }));
vi.mock('../follow-posts', () => ({ followPosts: phone.follow, rememberPosts: phone.remember }));

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    refresh: async () => ({ type: 'wifi', details: null, isConnected: true }),
    addEventListener: (hear: (network: object) => void) => {
      hear({ type: 'wifi', details: null, isConnected: true });
      return () => {};
    },
  },
}));

beforeEach(() => {
  phone.isLongTasksOn = false;
  vi.resetAllMocks();
  phone.wake.mockResolvedValue(undefined);
  phone.album.sync.mockResolvedValue(undefined);
  phone.send.mockResolvedValue(undefined);
  phone.start.mockResolvedValue(undefined);
  phone.follow.mockReturnValue(phone.unfollow);
  phone.remember.mockReturnValue(phone.forget);
  phone.fill.mockReturnValue(phone.stopFilling);
  phone.open.mockImplementation(async (current: () => boolean) => {
    const archive = {
      current,
      close: phone.close,
      links: { wake: phone.wake, list: phone.list },
      album: phone.album,
      films: { send: phone.send },
      sync: null as null | { foreground: typeof phone.foreground; stop: typeof phone.stop; start: typeof phone.start },
      enablePersonalStorage() {
        archive.sync = { foreground: phone.foreground, stop: phone.stop, start: phone.start };
      },
    };
    return archive;
  });
});
afterEach(cleanup);

describe('archive account and cloud lifetimes', () => {
  it('follows the posts of its attempts for as long as it is open', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.follow).toHaveBeenCalledExactlyOnceWith(currentArchive()));
    expect(phone.unfollow).not.toHaveBeenCalled();
    screen.unmount();
    expect(phone.unfollow).toHaveBeenCalledOnce();
  });

  it('looks for names that its videos miss for as long as it is open', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.fill).toHaveBeenCalledExactlyOnceWith(currentArchive()));
    expect(phone.stopFilling).not.toHaveBeenCalled();
    screen.unmount();
    expect(phone.stopFilling).toHaveBeenCalledOnce();
  });

  it('stops the downloads from iCloud with the account, and starts none after that', async () => {
    render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    const archive = currentArchive() as Archive;
    const { asked, openVideo } = fakeOpenings();
    Object.assign(archive, { openVideo });
    const downloads = cloudDownloads(archive);
    expect(phone.awake).toHaveBeenLastCalledWith(false, 'icloud-videos');
    act(() => downloads.add(['a', 'b', 'c']));
    expect(asked).toHaveLength(2);
    // No screen has to be open for it.
    expect(phone.awake).toHaveBeenLastCalledWith(true, 'icloud-videos');
    act(() => {
      phone.generation += 1;
      phone.authListeners.forEach((listener) => listener());
    });
    expect(asked.map(({ release }) => release.mock.calls.length)).toEqual([1, 1]);
    downloads.add(['d']);
    expect([asked.length, downloads.queue.current().items.size]).toEqual([2, 0]);
  });

  it('drops the import of an account that leaves before its library closes, and only then', async () => {
    const steps: string[] = [];
    const open = phone.open.getMockImplementation();
    phone.open.mockImplementation(async (current: () => boolean) => ({
      ...(await open?.(current)),
      key: 'key',
      run: (task: () => Promise<void>) => (current() ? task() : Promise.reject(new Error('Archive closed'))),
      catalog: { db: { runAsync: async (sql: string) => void steps.push(sql) } },
      close: async (lastWork?: () => Promise<void>) => {
        await lastWork?.();
        steps.push('close');
      },
    }));
    const others = ['DELETE FROM import_runs WHERE login IS NOT ?', 'DELETE FROM import_filings WHERE filedAt<?'];
    // With what was found about the videos, both as the last work of the archive.
    const dropped = ['DELETE FROM review_endings', 'DELETE FROM import_runs'];
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    screen.unmount();
    await waitFor(() => expect(steps).toEqual([...others, 'close']));
    render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    const mark = loginMark.make();
    act(() => {
      phone.generation += 1;
      phone.authListeners.forEach((listener) => listener());
      // At once, whatever becomes of the archive.
      expect(loginMark.current()).toBeNull();
    });
    await waitFor(() => expect(steps).toEqual([...others, 'close', ...others, ...dropped, 'close', ...others]));
    expect(loginMark.make()).not.toBe(mark);
  });

  it('leaves the screen to the policy of every long task with the flag on', async () => {
    phone.isLongTasksOn = true;
    render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    expect(phone.awake).not.toHaveBeenCalled();
  });

  it('remembers what the queue sends even when the library does not open', async () => {
    phone.open.mockRejectedValue(new Error('locked'));
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.open).toHaveBeenCalled());
    expect([phone.remember.mock.calls.length, phone.follow.mock.calls.length]).toEqual([1, 0]);
    screen.unmount();
    expect(phone.forget).toHaveBeenCalledOnce();
  });

  it('looks after linked videos at the start and each time the app comes back', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.wake).toHaveBeenCalledOnce());
    act(() => phone.state('background'));
    expect(phone.wake).toHaveBeenCalledOnce();
    act(() => phone.state('active'));
    expect(phone.wake).toHaveBeenCalledTimes(2);
    screen.unmount();
    expect(phone.listeners.size).toBe(0);
  });

  it('groups the videos in their album after a look at each link, and after a change here', async () => {
    const looking = Promise.withResolvers<void>();
    phone.wake.mockReturnValueOnce(looking.promise);
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.wake).toHaveBeenCalledOnce());
    expect(phone.album.sync).not.toHaveBeenCalled();
    await act(async () => looking.resolve());
    expect(phone.album.sync).toHaveBeenCalledOnce();
    phone.album.changed.mockClear();
    act(notifyArchive);
    expect(phone.album.changed).toHaveBeenCalledOnce();
    screen.unmount();
    phone.album.changed.mockClear();
    act(notifyArchive);
    expect(phone.album.changed).not.toHaveBeenCalled();
  });

  it('sends what was filmed to their photos at the start and on each return', async () => {
    phone.send.mockRejectedValueOnce(new Error('Closed'));
    render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.send).toHaveBeenCalledOnce());
    act(() => phone.state('background'));
    expect(phone.send).toHaveBeenCalledOnce();
    act(() => phone.state('active'));
    expect(phone.send).toHaveBeenCalledTimes(2);
  });

  it('opens personal storage once with the archive, which looks up by itself if they turned it on', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.start).toHaveBeenCalledOnce());
    const opened = currentArchive();
    expect(phone.foreground).toHaveBeenLastCalledWith(true);
    act(() => phone.state('background'));
    expect(phone.foreground).toHaveBeenLastCalledWith(false);
    screen.rerender(<ArchiveRuntime />);
    expect(currentArchive()).toBe(opened);
    expect([phone.start.mock.calls.length, phone.stop.mock.calls.length]).toEqual([1, 0]);
    screen.unmount();
    expect(phone.stop).toHaveBeenCalledOnce();
    expect(opened?.sync).toBeNull();
  });

  it('drops what was found about the videos with the account, not when it only closes', async () => {
    const runAsync = vi.fn(async (..._statement: [string, unknown[]]) => {});
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    Object.assign(currentArchive() as Archive, {
      catalog: { db: { runAsync } },
      run: () => Promise.reject(new Error('Archive closed')),
    });
    act(() => {
      phone.generation += 1;
      phone.authListeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(phone.open).toHaveBeenCalledTimes(2));
    await phone.close.mock.calls[0][0]();
    expect(runAsync.mock.calls).toEqual([
      ['DELETE FROM review_endings', []],
      ['DELETE FROM import_runs', []],
    ]);
    await waitFor(() => expect(currentArchive()).not.toBeNull());
    screen.unmount();
    await waitFor(() => expect(phone.close).toHaveBeenCalledTimes(2));
    expect(phone.close).toHaveBeenLastCalledWith(undefined);
  });

  it('still invalidates the handle synchronously when the credentials change', async () => {
    render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()?.sync).toBeTruthy());
    const original = currentArchive();
    act(() => {
      phone.generation++;
      phone.authListeners.forEach((callback) => callback());
      expect(original?.current()).toBe(false);
      expect(currentArchive()).toBeNull();
    });
    await waitFor(() => expect(phone.open).toHaveBeenCalledTimes(2));
    expect(currentArchive()).not.toBe(original);
    expect(phone.close).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    expect(phone.stop).toHaveBeenCalledOnce();
    expect(phone.start).toHaveBeenCalledTimes(2);
  });
});
