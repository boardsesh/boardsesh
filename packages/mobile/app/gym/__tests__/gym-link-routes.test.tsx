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
const browser = vi.hoisted(() => ({
  inApp: vi.fn(async () => {}),
  system: vi.fn(async (url: string, isValid: (url: string) => boolean) => isValid(url)),
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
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
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel?: string }) =>
    createElement('div', { 'data-testid': 'spinner', 'aria-label': accessibilityLabel }),
}));
vi.mock('../../../src/lib/launch-hold', () => ({ useLaunchHoldReleased: () => route.launchReady }));
vi.mock('../../../src/lib/open-url', () => ({ openExternalUrl: browser.inApp }));
vi.mock('../../../src/lib/open-external-link', () => ({ openValidatedUrl: browser.system }));
vi.mock('../../../src/lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));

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
    expect(redirectTarget()).toBe('/gyms/[gym]?gym=toolbox&scannedFrom=poster');
  });

  it('goes Home when the segment names no gym', () => {
    route.params = { gym: '..' };
    expect(redirectTarget()).toBe('/(tabs)/home');
  });

  it('never opens a browser for a gym page', () => {
    route.params = { gym: 'toolbox' };
    redirectTarget();
    expect(browser.inApp).not.toHaveBeenCalled();
    expect(browser.system).not.toHaveBeenCalled();
  });

  // `/gyms/mine` would open Gyms you run, not a gym whose slug is `mine`.
  it('opens the www gym page in the in-app browser for a slug spelled like a static screen', () => {
    route.params = { gym: 'mine' };
    const { container } = render(createElement(GymLinkRoute));

    expect(container.querySelector('a')).toBeNull();
    expect(browser.inApp).toHaveBeenCalledWith('https://www.boardsesh.com/gym/mine', 'gym-link-fallback');
    expect(browser.system).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  // The app never loads that gym, so the scan's pair goes to www, which counts it.
  it("hands a poster scan's pair to the www page for that slug", () => {
    route.params = { gym: 'mine', src: 'qr', medium: 'poster' };
    render(createElement(GymLinkRoute));

    expect(browser.inApp).toHaveBeenCalledWith(
      'https://www.boardsesh.com/gym/mine?src=qr&medium=poster',
      'gym-link-fallback',
    );
  });
});

describe('/gym/{slug}/… (print sheet, staff console)', () => {
  it('sends the print sheet to the system browser and puts Home underneath', () => {
    route.params = { gym: 'toolbox', rest: ['poster'] };
    render(createElement(GymSubpageLinkRoute));

    expect(browser.system).toHaveBeenCalledWith('https://www.boardsesh.com/gym/toolbox/poster', expect.any(Function));
    expect(browser.inApp).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/home');
    // Android presents the browser unreliably once a replace has started.
    expect(browser.system.mock.invocationCallOrder[0]).toBeLessThan(router.replace.mock.invocationCallOrder[0]);
  });

  it('sends the staff console, with its tab, where staff are signed in', () => {
    route.params = { gym: 'toolbox', rest: ['manage'], tab: 'boards' };
    render(createElement(GymSubpageLinkRoute));

    expect(browser.system).toHaveBeenCalledWith(
      'https://www.boardsesh.com/gym/toolbox/manage?tab=boards',
      expect.any(Function),
    );
    expect(router.replace).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/gyms/[gym]' }));
  });

  it('falls back to the in-app browser when the system browser will not open', async () => {
    browser.system.mockResolvedValueOnce(false);
    route.params = { gym: 'toolbox', rest: ['manage'] };
    render(createElement(GymSubpageLinkRoute));

    await vi.waitFor(() =>
      expect(browser.inApp).toHaveBeenCalledWith('https://www.boardsesh.com/gym/toolbox/manage', 'gym-link-fallback'),
    );
  });

  it('opens once across re-renders', () => {
    route.params = { gym: 'toolbox', rest: ['manage'] };
    const { rerender } = render(createElement(GymSubpageLinkRoute));
    rerender(createElement(GymSubpageLinkRoute));

    expect(browser.system).toHaveBeenCalledTimes(1);
  });

  // A cold-start update could reload the app under the browser (#6006).
  it('waits for the launch hold, with a spinner a screen reader can name', () => {
    route.params = { gym: 'toolbox', rest: ['poster'] };
    route.launchReady = false;
    const { rerender, getByTestId } = render(createElement(GymSubpageLinkRoute));

    expect(getByTestId('spinner').getAttribute('aria-label')).toBe('actions.loading');
    expect(browser.system).not.toHaveBeenCalled();

    route.launchReady = true;
    rerender(createElement(GymSubpageLinkRoute));
    expect(browser.system).toHaveBeenCalledTimes(1);
  });
});
