// @vitest-environment jsdom
//
// The browser app's video screen, imported by its explicit `.web` path: vitest resolves the bare specifier to the
// phone's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { row } from '../../../lib/climb-videos/__tests__/fixture';

const web = vi.hoisted(() => ({
  canWatch: true,
  auth: { isAuthenticated: true, isLoading: false },
  video: async (_id: string): Promise<unknown> => null,
  videoAsked: [] as string[],
  links: async (): Promise<unknown> => null,
  linksAsked: 0,
  pushed: [] as unknown[],
  dismissedTo: [] as unknown[],
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children: ReactNode }) => children }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => <a data-testid="redirect" href={href} />,
  router: {
    push: (to: unknown) => void web.pushed.push(to),
    dismissTo: (to: unknown) => void web.dismissedTo.push(to),
  },
}));
vi.mock('../../../lib/climb-videos/can-watch-in-browser.web', () => ({ canWatchInBrowser: () => web.canWatch }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => web.auth }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideo: (id: string) => {
    web.videoAsked.push(id);
    return web.video(id);
  },
  climbVideoPlayback: () => {
    web.linksAsked += 1;
    return web.links();
  },
}));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button onClick={onPress}>{accessibilityLabel}</button>
  ),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, actions }: { title: string; actions?: ReactNode }) => (
    <section aria-label={title}>{actions}</section>
  ),
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { VideoScreen } from '../VideoScreen.web';

const ID = '0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9';
const MINUTE = 60_000;
const closed = vi.fn();
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const player = () => document.querySelector('video');

async function open(id: string | undefined) {
  render(<VideoScreen id={id} onClose={closed} />);
  await settled();
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(web, {
    canWatch: true,
    auth: { isAuthenticated: true, isLoading: false },
    video: async (id: string) => row({ id, layoutId: 1 }),
    videoAsked: [],
    links: async () => ({
      hlsUrl: 'https://videos/one.m3u8',
      mp4Url: 'https://videos/one.mp4',
      posterUrl: 'https://videos/one.jpg',
      expiresAt: new Date(Date.now() + 90 * MINUTE).toISOString(),
    }),
    linksAsked: 0,
    pushed: [],
    dismissedTo: [],
  });
  closed.mockClear();
  // jsdom has no media pipeline. The player only has to ask the element to load.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  window.history.replaceState({}, '', `/video?id=${ID}`);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a video link in the browser', () => {
  it('plays the MP4 with the browser’s own controls, under the climb and the climber', async () => {
    await open(ID);
    const video = player();
    expect(video?.getAttribute('src')).toBe('https://videos/one.mp4');
    expect(video?.getAttribute('poster')).toBe('https://videos/one.jpg');
    expect([video?.hasAttribute('controls'), video?.hasAttribute('playsinline')]).toEqual([true, true]);
    expect(document.body.textContent).toContain('Floats Your Boat, V3 · 40°');
    expect(document.body.textContent).toContain('Video by Kim');
    fireEvent.click(screen.getByRole('button', { name: 'Open climb' }));
    expect(web.pushed).toEqual([expect.stringMatching(/^\/kilter\/.+\/40\/view\/floats-your-boat-climb-1$/)]);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('sends a signed-out visitor to sign in, and back to this video after', async () => {
    web.auth = { isAuthenticated: false, isLoading: false };
    await open(ID);
    expect(screen.getByTestId('redirect').getAttribute('href')).toBe(
      `/auth/login?next=${encodeURIComponent(`/video?id=${ID}`)}`,
    );
    expect([web.videoAsked, web.linksAsked]).toEqual([[], 0]);
  });

  it.each([
    ['a video it may not show', ID, async () => null],
    ['no answer', ID, async () => Promise.reject(new Error('offline'))],
    ['an id that is not one', 'video-1', async () => row()],
  ])('says the video isn’t available for %s', async (_label, id, answer) => {
    web.video = answer;
    await open(id);
    expect(screen.getByRole('region', { name: 'This video isn’t available' })).toBeTruthy();
    expect(player()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Find a climb' }));
    expect(web.dismissedTo).toEqual(['/(tabs)/climbs']);
  });

  it('goes back, as before, without an id or a browser that can play it', async () => {
    await open(undefined);
    web.canWatch = false;
    await open(ID);
    expect([closed.mock.calls.length, web.videoAsked]).toEqual([2, []]);
  });

  it('asks for a fresh link once when the one it has fails, then offers Try again', async () => {
    await open(ID);
    fireEvent.error(player() as HTMLVideoElement);
    await settled();
    expect(web.linksAsked).toBe(2);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.error(player() as HTMLVideoElement);
    await settled();
    expect(web.linksAsked).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settled();
    expect(web.linksAsked).toBe(3);
  });
});
