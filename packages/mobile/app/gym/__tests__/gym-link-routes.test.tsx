// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type Href = string | { pathname: string; params: Record<string, string> };

const route = vi.hoisted(() => ({
  params: {} as Record<string, string | string[]>,
  launchReady: true,
}));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
const browser = vi.hoisted(() => ({ open: vi.fn(async () => {}) }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: Href }) =>
    createElement('a', {
      'data-href': typeof href === 'string' ? href : `${href.pathname}?${new URLSearchParams(href.params).toString()}`,
    }),
  Stack: { Screen: () => null },
  useLocalSearchParams: () => route.params,
  useRouter: () => router,
}));
vi.mock('../../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));
vi.mock('../../../src/lib/launch-hold', () => ({ useLaunchHoldReleased: () => route.launchReady }));
vi.mock('../../../src/lib/open-url', () => ({ openExternalUrl: browser.open }));
vi.mock('../../../src/lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../src/lib/analytics', () => ({ track: vi.fn() }));

const { default: GymLinkRoute } = await import('../[gym]/index');
const { default: GymSubpageLinkRoute } = await import('../[gym]/[...rest]');

function redirectTarget(): string | null | undefined {
  return render(createElement(GymLinkRoute)).container.querySelector('a')?.getAttribute('data-href');
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  route.launchReady = true;
});

describe('/gym/{slug}', () => {
  it("opens the app's gym page for the slug", () => {
    route.params = { gym: 'toolbox' };
    expect(redirectTarget()).toBe('/gyms/[gym]?gym=toolbox');
  });

  it("hands a poster scan's pair to the gym page, which counts it", () => {
    route.params = { gym: 'toolbox', src: 'qr', medium: 'poster' };
    expect(redirectTarget()).toBe('/gyms/[gym]?gym=toolbox&src=qr&medium=poster');
  });

  it('goes Home when the segment names no gym', () => {
    route.params = { gym: '..' };
    expect(redirectTarget()).toBe('/(tabs)/home');
  });

  it('never opens the browser', () => {
    route.params = { gym: 'toolbox' };
    redirectTarget();
    expect(browser.open).not.toHaveBeenCalled();
  });
});

describe('/gym/{slug}/… (print sheet, staff console)', () => {
  it('reopens the print sheet in the in-app browser and puts Home underneath', () => {
    route.params = { gym: 'toolbox', rest: ['poster'] };
    render(createElement(GymSubpageLinkRoute));

    expect(browser.open).toHaveBeenCalledWith(
      'https://www.boardsesh.com/gym/toolbox/poster',
      'gym-subpage-link-fallback',
    );
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/home');
    // Android presents the browser unreliably once a replace has started.
    expect(browser.open.mock.invocationCallOrder[0]).toBeLessThan(router.replace.mock.invocationCallOrder[0]);
  });

  it('reopens the staff console on its tab, never the gym page', () => {
    route.params = { gym: 'toolbox', rest: ['manage'], tab: 'boards' };
    render(createElement(GymSubpageLinkRoute));

    expect(browser.open).toHaveBeenCalledWith(
      'https://www.boardsesh.com/gym/toolbox/manage?tab=boards',
      'gym-subpage-link-fallback',
    );
    expect(router.replace).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/gyms/[gym]' }));
  });

  it('opens once across re-renders', () => {
    route.params = { gym: 'toolbox', rest: ['manage'] };
    const { rerender } = render(createElement(GymSubpageLinkRoute));
    rerender(createElement(GymSubpageLinkRoute));

    expect(browser.open).toHaveBeenCalledTimes(1);
  });

  // A cold-start update could reload the app under the browser (#6006).
  it('waits for the launch hold before it opens anything', () => {
    route.params = { gym: 'toolbox', rest: ['poster'] };
    route.launchReady = false;
    const { rerender, getByTestId } = render(createElement(GymSubpageLinkRoute));

    expect(getByTestId('spinner')).toBeTruthy();
    expect(browser.open).not.toHaveBeenCalled();

    route.launchReady = true;
    rerender(createElement(GymSubpageLinkRoute));
    expect(browser.open).toHaveBeenCalledTimes(1);
  });
});
