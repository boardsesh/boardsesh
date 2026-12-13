import { describe, expect, it } from 'vitest';
import { routeBelowIsMyClimbs, type NavigationStateLike } from '../route-below-is-my-climbs';

function rootOver(below: NavigationStateLike['routes'][number]): NavigationStateLike {
  return { index: 1, routes: [below, { name: 'create-climb' }] };
}

function tabsShowing(leaf: { name: string; params?: object }): NavigationStateLike['routes'][number] {
  return {
    name: '(tabs)',
    state: {
      index: 1,
      routes: [{ name: 'climbs' }, { name: 'discover', state: { index: 1, routes: [{ name: 'index' }, leaf] } }],
    },
  };
}

describe('routeBelowIsMyClimbs', () => {
  it('finds My climbs under the creator, through the tabs and the Discover stack', () => {
    const state = rootOver(
      tabsShowing({ name: 'smart/[type]', params: { type: 'CREATED_CLIMBS', segment: 'drafts' } }),
    );
    expect(routeBelowIsMyClimbs(state)).toBe(true);
  });

  it('reads another smart list, or another screen, as somewhere else', () => {
    expect(routeBelowIsMyClimbs(rootOver(tabsShowing({ name: 'smart/[type]', params: { type: 'FAVORITES' } })))).toBe(
      false,
    );
    expect(routeBelowIsMyClimbs(rootOver(tabsShowing({ name: 'search' })))).toBe(false);
  });

  it('is false with nothing under the creator, or no state at all', () => {
    expect(routeBelowIsMyClimbs({ index: 0, routes: [{ name: 'create-climb' }] })).toBe(false);
    expect(routeBelowIsMyClimbs(undefined)).toBe(false);
  });
});
