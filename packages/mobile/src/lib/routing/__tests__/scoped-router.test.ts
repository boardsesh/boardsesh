import { beforeEach, describe, expect, it, vi } from 'vitest';

// Expo Router's own order of events: the exported `router` starts out full of
// functions that throw, and the real ones are assigned onto that same object after
// the first render. Every module that imports it has already run by then.
const { router, screenRouter } = vi.hoisted(() => {
  const unavailable = () => {
    throw new Error('The imperative router is unavailable before the first render has finished.');
  };
  const methods = ['push', 'navigate', 'replace', 'back', 'canGoBack', 'dismiss', 'dismissTo', 'dismissAll'];
  return {
    router: Object.fromEntries(methods.map((method) => [method, unavailable])) as Record<string, unknown>,
    // `useRouter` hands every screen its own router, never the exported one.
    screenRouter: { push: vi.fn(), back: vi.fn() },
  };
});
vi.mock('expo-router', () => ({ router, useRouter: () => screenRouter }));

import { publishNavigationScope, scopedRouter, useScopedRouter } from '../scoped-navigation';

function finishFirstRender() {
  const ready = {
    push: vi.fn(),
    navigate: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    canGoBack: vi.fn(() => true),
    dismiss: vi.fn(),
    dismissTo: vi.fn(),
    dismissAll: vi.fn(),
  };
  Object.assign(router, ready);
  return ready;
}

describe('the shared router after the first render', () => {
  beforeEach(() => publishNavigationScope(['(tabs)', 'discover']));

  it('goes back and dismisses with the real functions, not the ones it saw at import', () => {
    const ready = finishFirstRender();
    expect(scopedRouter.canGoBack()).toBe(true);
    scopedRouter.back();
    scopedRouter.dismiss(2);
    scopedRouter.dismissTo('/(tabs)/home');
    scopedRouter.dismissAll();
    expect(ready.back).toHaveBeenCalledOnce();
    expect(ready.dismiss).toHaveBeenCalledWith(2);
    expect(ready.dismissTo).toHaveBeenCalledWith('/(tabs)/home');
    expect(ready.dismissAll).toHaveBeenCalledOnce();
  });

  it('still sends Settings to the tab the climber is on', () => {
    const ready = finishFirstRender();
    scopedRouter.push('/settings/general');
    scopedRouter.navigate('/settings/general');
    scopedRouter.replace('/settings/general');
    for (const go of [ready.push, ready.navigate, ready.replace]) {
      expect(go).toHaveBeenCalledWith('/(tabs)/discover/settings/general');
    }
  });

  it('gives a screen the same router on every render, scoped as well', () => {
    const first = useScopedRouter();
    expect(useScopedRouter()).toBe(first);
    first.push('/settings/general');
    first.back();
    expect(screenRouter.push).toHaveBeenCalledWith('/(tabs)/discover/settings/general');
    expect(screenRouter.back).toHaveBeenCalledOnce();
  });
});
