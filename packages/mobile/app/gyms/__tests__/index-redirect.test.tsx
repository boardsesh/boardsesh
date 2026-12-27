// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const env = vi.hoisted(() => ({ fullScreenMap: false }));

vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: { pathname: string; params: Record<string, string> } }) =>
    createElement('a', { 'data-href': `${href.pathname}?${new URLSearchParams(href.params).toString()}` }),
  useLocalSearchParams: () => ({ returnTo: '/home', source: 'onboarding' }),
}));
vi.mock('../../../src/components/gym-directory/GymFinderMapScreen', () => ({
  GymFinderMapScreen: () => createElement('main', null, 'old map'),
}));
vi.mock('../../../src/lib/gym-map/use-full-screen-gym-map', () => ({
  useFullScreenGymMap: () => env.fullScreenMap,
}));

import GymDiscovery from '../index';

afterEach(cleanup);

describe('/gyms and the full-screen map', () => {
  it('keeps the old map where the full-screen map is not served (Android, web)', () => {
    env.fullScreenMap = false;
    expect(render(<GymDiscovery />).container.textContent).toBe('old map');
  });

  it('hands over to /gym-map with the same params on iOS', () => {
    env.fullScreenMap = true;
    const link = render(<GymDiscovery />).container.querySelector('a');
    expect(link?.getAttribute('data-href')).toBe('/gym-map?returnTo=%2Fhome&source=onboarding');
  });
});
