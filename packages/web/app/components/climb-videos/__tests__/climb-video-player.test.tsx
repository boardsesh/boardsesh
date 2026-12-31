// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { ClimbVideoPlayback, WatchableVideo } from '@/app/lib/climb-videos/climb-video-requests';

const server = vi.hoisted(() => ({
  answers: [] as (() => Promise<unknown>)[],
  asked: 0,
}));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/lib/climb-videos/climb-video-requests', async (importActual) => ({
  ...(await importActual<typeof import('@/app/lib/climb-videos/climb-video-requests')>()),
  fetchClimbVideoPlayback: () => {
    server.asked += 1;
    return (server.answers.shift() ?? (() => new Promise(() => {})))();
  },
}));

import ClimbVideoPlayer, { videoAspectRatio } from '../climb-video-player';

const SIGNED_OUT = { ready: true, token: null, key: 'anonymous' } as const;
const VIDEO: WatchableVideo = {
  id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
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
  posterUrl: 'https://video.example/poster-small.jpg?sig=a',
  climber: { displayName: 'Sam' },
};
const links = (mp4Url: string): ClimbVideoPlayback => ({
  hlsUrl: `${mp4Url}.m3u8`,
  mp4Url,
  posterUrl: `${mp4Url}.jpg`,
  expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
});
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const renderPlayer = () =>
  render(
    <ClimbVideoPlayer video={VIDEO} viewer={SIGNED_OUT} playLabel="Play the video by Sam" videoLabel="Video by Sam" />,
  );

let playSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  server.answers = [];
  server.asked = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a climb video player', () => {
  it('shows the cover, and asks for no link before play', async () => {
    const { container } = renderPlayer();
    await settled();
    expect(server.asked).toBe(0);
    expect(container.querySelector('video')).toBeNull();
    const button = screen.getByRole('button', { name: 'Play the video by Sam' });
    expect(button.querySelector('img')?.getAttribute('src')).toBe(VIDEO.posterUrl);
  });

  it('takes the box’s shape from the video, and 9:16 when the sizes are missing', () => {
    expect(videoAspectRatio({ width: 1080, height: 1920 })).toBe(0.5625);
    expect(videoAspectRatio({ width: 1920, height: 1080 })).toBeCloseTo(1.778, 3);
    expect(videoAspectRatio({ width: null, height: 1920 })).toBe(9 / 16);
    expect(videoAspectRatio({ width: 0, height: 0 })).toBe(9 / 16);
  });

  it('starts the MP4 from the press itself (no autoplay attribute), and moves focus to the player', async () => {
    server.answers = [async () => links('https://video.example/video-720.mp4?sig=b')];
    const { container } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    expect(screen.getByRole('status').textContent).toBe('Getting the video…');
    await settled();
    const video = container.querySelector('video') as HTMLVideoElement;
    expect(server.asked).toBe(1);
    expect(video.getAttribute('src')).toBe('https://video.example/video-720.mp4?sig=b');
    expect(video.hasAttribute('autoplay')).toBe(false);
    expect(video.controls).toBe(true);
    expect(video.getAttribute('preload')).toBe('metadata');
    expect(video.getAttribute('aria-label')).toBe('Video by Sam');
    expect(video.querySelector('track')).toBeNull();
    expect(document.activeElement).toBe(video);
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it('asks for one fresh link when the source fails, and says so after a second failure', async () => {
    server.answers = [async () => links('first.mp4'), async () => links('second.mp4')];
    const { container } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    await settled();
    fireEvent.error(container.querySelector('video') as HTMLVideoElement);
    await settled();
    expect(server.asked).toBe(2);
    expect(container.querySelector('video')?.getAttribute('src')).toBe('second.mp4');
    fireEvent.error(container.querySelector('video') as HTMLVideoElement);
    await settled();
    expect(server.asked).toBe(2);
    expect(container.querySelector('video')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe("This video didn't load.");

    server.answers = [async () => links('third.mp4')];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(container.querySelector('video')?.getAttribute('src')).toBe('third.mp4');
  });

  it('says the video did not load when asking again after a dead link gets no answer', async () => {
    server.answers = [async () => links('first.mp4'), () => Promise.reject(new Error('offline'))];
    const { container } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    await settled();
    fireEvent.error(container.querySelector('video') as HTMLVideoElement);
    await settled();
    expect(server.asked).toBe(2);
    expect(container.querySelector('video')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe("This video didn't load.");
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('keeps playing from the same place when a fresh link replaces the old one', async () => {
    vi.useFakeTimers();
    try {
      const soon = (mp4Url: string): ClimbVideoPlayback => ({
        ...links(mp4Url),
        expiresAt: new Date(Date.now() + 2 * 60_000).toISOString(),
      });
      server.answers = [async () => soon('first.mp4'), async () => links('second.mp4')];
      const { container } = renderPlayer();
      fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      const video = container.querySelector('video') as HTMLVideoElement;
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 42 });
      playSpy.mockClear();
      // The refresh comes a minute before the first link ends.
      await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
      expect(server.asked).toBe(2);
      expect(video.getAttribute('src')).toBe('second.mp4');
      // Asked to play at once: that loads the new source whatever the browser preloads.
      expect(playSpy).toHaveBeenCalledTimes(1);
      video.currentTime = 0;
      fireEvent(video, new Event('loadedmetadata'));
      expect(video.currentTime).toBe(42);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says a refused video is not available, with nothing to try again', async () => {
    const errors = [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }];
    server.answers = [() => Promise.reject(Object.assign(new Error('no'), { response: { status: 200, errors } }))];
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    await settled();
    expect(screen.getByRole('status').textContent).toBe("This video isn't available any more.");
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers to try again when no answer came', async () => {
    server.answers = [() => Promise.reject(new Error('offline')), async () => links('later.mp4')];
    const { container } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play the video by Sam' }));
    await settled();
    expect(screen.getByRole('status').textContent).toBe("This video didn't load.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(container.querySelector('video')?.getAttribute('src')).toBe('later.mp4');
  });
});
