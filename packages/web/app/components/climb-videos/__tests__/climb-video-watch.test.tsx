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
  answers: [] as (() => Promise<unknown>)[],
  asked: [] as { id: string; token: string | null }[],
  linksAsked: 0,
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
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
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
  fetchClimbVideo: (id: string, token: string | null) => {
    server.asked.push({ id, token });
    return (server.answers.shift() ?? (() => new Promise(() => {})))();
  },
  fetchClimbVideoPlayback: () => {
    server.linksAsked += 1;
    return new Promise(() => {});
  },
}));

import ClimbVideoWatch, { videoClimbHref } from '../climb-video-watch';

const VIDEO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const VIDEO: WatchableVideo = {
  id: VIDEO_ID,
  boardName: 'kilter',
  climbUuid: 'ABCDEF0123456789ABCDEF0123456789',
  climbName: 'Test Climb',
  layoutId: 1,
  difficulty: '6c/V5',
  angle: 40,
  state: 'READY',
  postedAt: '2026-12-01T10:00:00.000Z',
  width: 1080,
  height: 1920,
  posterUrl: 'https://video.example/poster-small.jpg?sig=x',
  climber: { displayName: 'Sam' },
};
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const visit = (search: string) => window.history.replaceState(null, '', `/video${search}`);
const UNAVAILABLE = "This video isn't available";

beforeEach(() => {
  server.answers = [];
  server.asked = [];
  server.linksAsked = 0;
  server.viewer = { ready: true, token: null, key: 'anonymous' };
  server.retiring = false;
});
afterEach(cleanup);

describe('the page of a shared climb video', () => {
  it('server-renders the same waiting box for every link, with no video in it', () => {
    const html = renderToString(<ClimbVideoWatch />);
    expect(html).toContain('Getting the video…');
    expect(html).not.toContain(VIDEO_ID);
    expect(html).not.toContain('<video');
    expect(html).not.toContain('<img');
    expect(server.asked).toEqual([]);
  });

  it.each([
    ['no id', ''],
    ['a malformed id', '?id=not-a-video'],
    ['an upper-case id', `?id=${VIDEO_ID.toUpperCase()}`],
  ])('says %s is not available without asking anything', async (_label, search) => {
    visit(search);
    render(<ClimbVideoWatch />);
    await settled();
    expect(screen.getByRole('heading', { name: UNAVAILABLE })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find your board' }).getAttribute('href')).toBe('/boards');
    expect(server.asked).toEqual([]);
  });

  it('says the same for a video the server does not give this visitor', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.answers = [async () => null];
    render(<ClimbVideoWatch />);
    await settled();
    expect(server.asked).toEqual([{ id: VIDEO_ID, token: null }]);
    expect(screen.getByRole('heading', { name: UNAVAILABLE })).toBeTruthy();
  });

  it('shows the climb, its grade and angle, who filmed it and a way to the climb, then plays on the press', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.answers = [async () => VIDEO];
    render(<ClimbVideoWatch />);
    await settled();
    expect(screen.getByRole('heading', { name: 'Test Climb' })).toBeTruthy();
    expect(screen.getByText('V5 (6c) at 40°')).toBeTruthy();
    expect(screen.getByText('Video by Sam')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the climb' }).getAttribute('href')).toBe(videoClimbHref(VIDEO));
    expect(server.linksAsked).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    await settled();
    expect(server.linksAsked).toBe(1);
  });

  it('asks as a signed-in visitor once their token is there', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.viewer = { ready: false };
    server.answers = [async () => VIDEO];
    const { rerender } = render(<ClimbVideoWatch />);
    await settled();
    expect(server.asked).toEqual([]);
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    rerender(<ClimbVideoWatch />);
    await settled();
    expect(server.asked).toEqual([{ id: VIDEO_ID, token: 'token-a' }]);
  });

  it('offers to try again when the session guard drops the reply while the account stays the same', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    server.answers = [() => Promise.reject(new SessionSupersededError()), async () => VIDEO];
    render(<ClimbVideoWatch />);
    await settled();
    expect(screen.getByRole('status').textContent).toBe("The video didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(screen.getByRole('heading', { name: 'Test Climb' })).toBeTruthy();
  });

  it('keeps saying it is getting the video while the page moves to another account', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    server.retiring = true;
    server.answers = [() => Promise.reject(new SessionSupersededError())];
    render(<ClimbVideoWatch />);
    await settled();
    expect(screen.getByText('Getting the video…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers to try again when no answer came', async () => {
    visit(`?id=${VIDEO_ID}`);
    server.answers = [() => Promise.reject(new Error('offline')), async () => VIDEO];
    render(<ClimbVideoWatch />);
    await settled();
    expect(screen.getByRole('status').textContent).toBe("The video didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(screen.getByRole('heading', { name: 'Test Climb' })).toBeTruthy();
  });

  it('says so when a signed-in visitor’s token did not come, and asks for it again on Try again', async () => {
    visit(`?id=${VIDEO_ID}`);
    const retry = vi.fn();
    server.viewer = { ready: false, failed: true, retry };
    render(<ClimbVideoWatch />);
    await settled();
    expect(server.asked).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe("The video didn't load. Check your signal and try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('videoClimbHref', () => {
  it('names the climb’s www page on its layout’s default board', () => {
    expect(videoClimbHref(VIDEO)).toMatch(/^\/kilter\/.+\/40\/view\/test-climb-ABCDEF0123456789ABCDEF0123456789$/i);
  });

  it('has nothing for a spray wall or a video without the climb’s layout', () => {
    expect(videoClimbHref({ ...VIDEO, boardName: 'spray' })).toBeNull();
    expect(videoClimbHref({ ...VIDEO, layoutId: null })).toBeNull();
  });
});
