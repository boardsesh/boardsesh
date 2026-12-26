// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveRuntime } from '../ArchiveRuntime';
import { currentArchive } from '../use-archive';
import { notifyArchive, subscribeArchive } from '../changes';

const phone = vi.hoisted(() => ({
  personal: undefined as boolean | undefined,
  links: undefined as boolean | undefined,
  generation: 0,
  authListeners: new Set<() => void>(),
  open: vi.fn(),
  foreground: vi.fn(),
  remove: vi.fn(),
  state: (_state: string) => {},
  close: vi.fn(),
  start: vi.fn(),
  follow: vi.fn(),
  unfollow: vi.fn(),
  remember: vi.fn(),
  forget: vi.fn(),
  stop: vi.fn(),
  wake: vi.fn(),
  list: { changed: vi.fn(), save: vi.fn() },
  album: { changed: vi.fn(), sync: vi.fn() },
  send: vi.fn(),
  keepHere: vi.fn(),
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../../../providers/feature-flag-context', () => ({
  useFeatureFlag: (key: string) => (key === 'video-links' ? phone.links : phone.personal),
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
    addEventListener: (_event: string, callback: typeof phone.state) => {
      phone.state = callback;
      return { remove: phone.remove };
    },
  },
}));
vi.mock('../../video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../archive', () => ({ openArchive: phone.open }));
vi.mock('../follow-posts', () => ({ followPosts: phone.follow, rememberPosts: phone.remember }));

beforeEach(() => {
  vi.resetAllMocks();
  phone.personal = undefined;
  phone.links = undefined;
  phone.wake.mockResolvedValue(undefined);
  phone.album.sync.mockResolvedValue(undefined);
  phone.send.mockResolvedValue(undefined);
  phone.keepHere.mockResolvedValue(undefined);
  phone.start.mockResolvedValue(undefined);
  phone.follow.mockReturnValue(phone.unfollow);
  phone.remember.mockReturnValue(phone.forget);
  phone.open.mockImplementation(async (current: () => boolean) => {
    const archive = {
      current,
      close: phone.close,
      links: { wake: phone.wake, list: phone.list },
      album: phone.album,
      films: { send: phone.send, keepHere: phone.keepHere },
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
    expect(phone.remove).toHaveBeenCalledOnce();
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

  it('sends what was filmed to their photos at the start and on each return, only for those who have links', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.wake).toHaveBeenCalledOnce());
    act(() => phone.state('active'));
    expect(phone.send).not.toHaveBeenCalled();
    phone.links = true;
    phone.send.mockRejectedValueOnce(new Error('Closed'));
    screen.rerender(<ArchiveRuntime />);
    expect(phone.send).toHaveBeenCalledOnce();
    act(() => phone.state('background'));
    expect(phone.send).toHaveBeenCalledOnce();
    act(() => phone.state('active'));
    expect(phone.send).toHaveBeenCalledTimes(2);
    expect(phone.keepHere).not.toHaveBeenCalled();
  });

  it('lets personal storage have them once links are turned off, and sends none', async () => {
    phone.links = false;
    render(<ArchiveRuntime />);
    await waitFor(() => expect(phone.keepHere).toHaveBeenCalledExactlyOnceWith({ quietly: true }));
    act(() => phone.state('active'));
    expect(phone.send).not.toHaveBeenCalled();
  });

  it('allows a camera session to keep its archive when the cloud flag arrives or turns off', async () => {
    const screen = render(<ArchiveRuntime />);
    await waitFor(() => expect(currentArchive()).toBeTruthy());
    const recording = currentArchive();
    expect(recording?.sync).toBeNull();
    const hidden = vi.fn();
    const unsubscribe = subscribeArchive(() => {
      if (!currentArchive()) {
        hidden();
      }
    });
    try {
      phone.personal = true;
      screen.rerender(<ArchiveRuntime />);
      expect(currentArchive()).toBe(recording);
      expect(phone.start).toHaveBeenCalledOnce();
      expect(phone.foreground).toHaveBeenLastCalledWith(true);
      act(() => phone.state('background'));
      expect(phone.foreground).toHaveBeenLastCalledWith(false);
      phone.personal = false;
      screen.rerender(<ArchiveRuntime />);
      expect(recording?.current()).toBe(true);
      expect(recording?.sync).toBeNull();
      expect(phone.remove).toHaveBeenCalledOnce();
      expect(phone.stop).toHaveBeenCalledOnce();
      expect(hidden).not.toHaveBeenCalled();
      expect(phone.close).not.toHaveBeenCalled();
      expect(phone.open).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
  });

  it('still invalidates the handle synchronously when the credentials change', async () => {
    phone.personal = true;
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
    expect(phone.close).toHaveBeenCalledOnce();
    expect(phone.stop).toHaveBeenCalledOnce();
    expect(phone.start).toHaveBeenCalledTimes(2);
  });
});
