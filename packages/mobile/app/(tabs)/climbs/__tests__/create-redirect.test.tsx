// @vitest-environment jsdom
import { createElement } from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routeParams = vi.hoisted(() => ({ current: {} as Record<string, string | string[]> }));
const stackIndex = vi.hoisted(() => ({ current: 0 }));
const calls = vi.hoisted(() => ({ order: [] as string[] }));
const router = vi.hoisted(() => ({
  push: vi.fn((_href: unknown) => calls.order.push('push')),
  replace: vi.fn((_href: unknown) => calls.order.push('replace')),
}));
const navigation = vi.hoisted(() => ({
  getState: vi.fn(() => ({ index: stackIndex.current })),
  goBack: vi.fn(() => calls.order.push('goBack')),
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => routeParams.current,
  useRouter: () => router,
  useNavigation: () => navigation,
}));

import CreateClimbRedirect from '../create';

const PARAMS = { boardName: 'kilter', layoutId: '1', sizeId: '10', setIds: '1,2', angle: '40' };

beforeEach(() => {
  routeParams.current = PARAMS;
  stackIndex.current = 0;
  calls.order = [];
  router.push.mockClear();
  router.replace.mockClear();
  navigation.goBack.mockClear();
});

describe('old New climb path', () => {
  it('opens the editor above the tabs from a deep link, never replacing them', () => {
    // A cold deep link opens this path alone in the Climbs stack.
    render(createElement(CreateClimbRedirect));

    // The placeholder becomes the Climbs list inside the tab stack, and the
    // editor is pushed on top, so closing it lands on the list with the tabs
    // still mounted.
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs');
    expect(router.push).toHaveBeenCalledWith({ pathname: '/create-climb', params: PARAMS });
    expect(calls.order).toEqual(['replace', 'push']);
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('steps back to the screen it was opened from before pushing the editor', () => {
    stackIndex.current = 1;
    render(createElement(CreateClimbRedirect));

    expect(calls.order).toEqual(['goBack', 'push']);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('forwards once, even when it renders again', () => {
    const screen = render(createElement(CreateClimbRedirect));
    screen.rerender(createElement(CreateClimbRedirect));
    expect(router.push).toHaveBeenCalledTimes(1);
  });
});
