// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { SessionSupersededError } from '@/app/lib/auth/session-guard';
import type { WatchableVideo } from '@/app/lib/climb-videos/climb-video-requests';
import type { VideoViewer } from '../use-video-viewer';

const server = vi.hoisted(() => ({
  lists: [] as (() => Promise<unknown>)[],
  asked: [] as { boardName: string; climbUuid: string; token: string | null }[],
  linksAsked: 0,
  /** Link requests left waiting, by video, for a test that answers them in its own order. */
  pending: new Map<string, { resolve: (links: unknown) => void; reject: (error: unknown) => void }>(),
  viewer: { ready: true, token: null, key: 'anonymous' } as VideoViewer,
  /** The session guard is moving the page to another account. */
  retiring: false,
}));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../use-video-viewer', () => ({ useVideoViewer: () => server.viewer }));
vi.mock('@/app/lib/auth/session-guard', async (importActual) => {
  const actual = await importActual<typeof import('@/app/lib/auth/session-guard')>();
  return {
    ...actual,
    browserSessionGuard: () => {
      const guard = actual.browserSessionGuard();
      return { ...guard, isRetiring: () => server.retiring || guard.isRetiring() };
    },
  };
});
vi.mock('@/app/lib/climb-videos/climb-video-requests', async (importActual) => ({
  ...(await importActual<typeof import('@/app/lib/climb-videos/climb-video-requests')>()),
  // The real cap rule on the answer, so a test hands over what the server would.
  fetchClimbVideos: (boardName: string, climbUuid: string, token: string | null) => {
    server.asked.push({ boardName, climbUuid, token });
    return (server.lists.shift() ?? (() => new Promise(() => {})))().then((videos) => ({
      videos,
      reachedCap: (videos as unknown[]).length >= 50,
    }));
  },
  fetchClimbVideoPlayback: (id: string) => {
    server.linksAsked += 1;
    return new Promise((resolve, reject) => server.pending.set(id, { resolve, reject }));
  },
}));

import ClimbVideosDisclosure from '../climb-videos-disclosure';

const video = (id: string, displayName: string | null): WatchableVideo => ({
  id,
  boardName: 'kilter',
  climbUuid: 'CLIMB',
  climbName: 'Test Climb',
  layoutId: 1,
  difficulty: '6c/V5',
  angle: 40,
  state: 'READY',
  postedAt: '2026-12-01T10:00:00.000Z',
  width: 1080,
  height: 1920,
  posterUrl: `https://video.example/${id}/poster-small.jpg?sig=x`,
  climber: { displayName },
});
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const renderDisclosure = (count = 3) =>
  render(<ClimbVideosDisclosure boardName="kilter" climbUuid="CLIMB" count={count} />);
const open = () => fireEvent.click(screen.getByRole('button', { name: /^Watch the video/ }));
const linksFor = (id: string) => ({
  hlsUrl: `${id}.m3u8`,
  mp4Url: `${id}.mp4`,
  posterUrl: `${id}.jpg`,
  expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
});
/** Two cards on the page, the players' media calls stubbed; `play` records which element was started. */
const openTwo = async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  server.lists = [async () => [video('one', 'Sam'), video('two', 'Ada')]];
  const { container } = renderDisclosure();
  open();
  await settled();
  return { play, container };
};
const answer = async (id: string, links: unknown) => {
  await act(async () => server.pending.get(id)?.resolve(links));
  await settled();
};

beforeEach(() => {
  server.lists = [];
  server.asked = [];
  server.linksAsked = 0;
  server.pending.clear();
  server.viewer = { ready: true, token: null, key: 'anonymous' };
  server.retiring = false;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the videos on a climb page', () => {
  it('server-renders one closed button and no video, poster or link', () => {
    const html = renderToString(<ClimbVideosDisclosure boardName="kilter" climbUuid="CLIMB" count={3} />);
    expect(html).toContain('Watch the videos');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('<video');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('video.example');
    expect(html).not.toContain('VideoObject');
    expect(server.asked).toEqual([]);
  });

  it('says "Watch the video" for one', () => {
    renderDisclosure(1);
    expect(screen.getByRole('button', { name: 'Watch the video' })).toBeTruthy();
  });

  it('names no number it may not reach, and says so when the server stops at its 50 of 51', async () => {
    server.lists = [async () => Array.from({ length: 50 }, (_, index) => video(`video-${index}`, 'Sam'))];
    renderDisclosure(51);
    expect(screen.queryByRole('button', { name: /51/ })).toBeNull();
    open();
    await settled();
    expect(screen.getAllByRole('button', { name: 'Play the video by Sam' })).toHaveLength(50);
    expect(screen.getByText('Showing the newest 50 of 51.')).toBeTruthy();
    // 50 cards take about 2 s in jsdom, and over 5 s on a loaded machine.
  }, 15_000);

  it('adds no note to a list that is whole, or short for this visitor alone', async () => {
    server.lists = [async () => [video('one', 'Sam'), video('two', 'Ada')]];
    renderDisclosure(3);
    open();
    await settled();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it('asks for nothing until the press, then keeps the space while the list loads', async () => {
    const { container } = renderDisclosure();
    await settled();
    expect(server.asked).toEqual([]);
    open();
    await settled();
    expect(server.asked).toEqual([{ boardName: 'kilter', climbUuid: 'CLIMB', token: null }]);
    expect(screen.getByRole('status').textContent).toBe('Getting the videos…');
    expect(container.querySelectorAll('ul[aria-hidden] li')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Hide the videos' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('shows a cover card per video, with who posted it, the angle and the day, and asks for no link yet', async () => {
    server.lists = [async () => [video('one', 'Sam'), video('two', null)]];
    renderDisclosure(2);
    open();
    await settled();
    expect(screen.getByRole('button', { name: 'Play the video by Sam' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play the video' })).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.getByText('A climber')).toBeTruthy();
    expect(screen.getAllByText('40° · Dec 1, 2026')).toHaveLength(2);
    expect(server.linksAsked).toBe(0);
  });

  it('says honestly when there is nothing to watch after all', async () => {
    server.lists = [async () => []];
    renderDisclosure();
    open();
    await settled();
    expect(screen.getByRole('status').textContent).toBe('No videos to watch here right now.');
  });

  it('says the list did not load, and asks again on Try again', async () => {
    server.lists = [() => Promise.reject(new Error('offline')), async () => [video('one', 'Sam')]];
    renderDisclosure();
    open();
    await settled();
    expect(screen.getByRole('status').textContent).toBe("The videos didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(server.asked).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Play the video by Sam' })).toBeTruthy();
  });

  it('offers Try again when the session guard drops the reply while the account stays the same', async () => {
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    server.lists = [() => Promise.reject(new SessionSupersededError()), async () => [video('one', 'Sam')]];
    renderDisclosure();
    open();
    await settled();
    expect(screen.getByRole('status').textContent).toBe("The videos didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(server.asked).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Play the video by Sam' })).toBeTruthy();
  });

  it('keeps saying it is getting the videos while the page moves to another account', async () => {
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    server.retiring = true;
    server.lists = [() => Promise.reject(new SessionSupersededError())];
    renderDisclosure();
    open();
    await settled();
    expect(screen.getByRole('status').textContent).toBe('Getting the videos…');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('waits for a signed-in visitor’s token and asks as them', async () => {
    server.viewer = { ready: false };
    server.lists = [async () => [video('one', 'Sam')]];
    const { rerender } = renderDisclosure();
    open();
    await settled();
    expect(server.asked).toEqual([]);
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    rerender(<ClimbVideosDisclosure boardName="kilter" climbUuid="CLIMB" count={3} />);
    await settled();
    expect(server.asked).toEqual([{ boardName: 'kilter', climbUuid: 'CLIMB', token: 'token-a' }]);
  });

  it('says so when a signed-in visitor’s token did not come, and asks for it again on Try again', async () => {
    const retry = vi.fn();
    server.viewer = { ready: false, failed: true, retry };
    renderDisclosure();
    open();
    await settled();
    expect(server.asked).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe("The videos didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(server.asked).toEqual([]);
  });

  it('lets the list take the section’s whole width, so cards sit in columns', async () => {
    server.lists = [async () => [video('one', 'Sam'), video('two', 'Ada')]];
    renderDisclosure();
    open();
    await settled();
    const panel = screen.getByRole('button', { name: 'Hide the videos' }).nextElementSibling as HTMLElement;
    // The section aligns its children at the start, which would shrink the grid to one 140px column.
    expect(getComputedStyle(panel).alignSelf).toBe('stretch');
  });

  it('starts only the video pressed last, whichever link comes first', async () => {
    const { play, container } = await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Ada' }));
    await answer('two', linksFor('two'));
    await answer('one', linksFor('one'));
    const [first, second] = Array.from(container.querySelectorAll('video'));
    expect(first.getAttribute('src')).toBe('one.mp4');
    expect(play.mock.contexts).toEqual([second]);
    expect(document.activeElement).toBe(second);
  });

  it('leaves focus in the video pressed last when an earlier press fails after it', async () => {
    const { container } = await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Ada' }));
    await answer('two', linksFor('two'));
    const playing = container.querySelector('video');
    expect(document.activeElement).toBe(playing);
    await act(async () => server.pending.get('one')?.reject(new Error('offline')));
    await settled();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(document.activeElement).toBe(playing);
  });

  it('does not start a link that comes late over the video the visitor played since', async () => {
    const { play, container } = await openTwo();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Ada' }));
    await answer('one', linksFor('one'));
    const first = container.querySelector('video') as HTMLVideoElement;
    expect(play.mock.contexts).toEqual([]);
    // The visitor starts Sam's video with its own controls while Ada's link is still coming.
    fireEvent.play(first);
    await answer('two', linksFor('two'));
    const second = container.querySelectorAll('video')[1];
    expect(second.getAttribute('src')).toBe('two.mp4');
    expect(play.mock.contexts).toEqual([]);
    expect(document.activeElement).not.toBe(second);
  });

  it('closes again, and drops the players with it', async () => {
    server.lists = [async () => [video('one', 'Sam')]];
    const { container } = renderDisclosure();
    open();
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the videos' }));
    expect(container.querySelector('[data-climb-video-stage]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch the videos' }).getAttribute('aria-expanded')).toBe('false');
  });
});
