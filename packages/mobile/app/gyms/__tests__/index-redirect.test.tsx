// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const flags = vi.hoisted(() => ({ gymFinderV2: undefined as boolean | undefined }));

vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: { pathname: string; params: Record<string, string> } }) =>
    createElement('a', { 'data-href': `${href.pathname}?${new URLSearchParams(href.params).toString()}` }),
  useLocalSearchParams: () => ({ returnTo: '/home', source: 'onboarding' }),
}));
vi.mock('../../../src/components/gym-directory/GymFinderMapScreen', () => ({
  GymFinderMapScreen: () => createElement('main', null, 'old map'),
}));
vi.mock('../../../src/lib/gym-map/use-gym-finder-v2', () => ({
  useGymFinderV2: () => flags.gymFinderV2 === true,
}));

import GymDiscovery from '../index';

afterEach(cleanup);

describe('/gyms and gym-finder-v2', () => {
  it('keeps the old map while the flag is off or unresolved', () => {
    flags.gymFinderV2 = undefined;
    expect(render(<GymDiscovery />).container.textContent).toBe('old map');
  });

  it('hands over to /gym-map with the same params when the flag is on', () => {
    flags.gymFinderV2 = true;
    const link = render(<GymDiscovery />).container.querySelector('a');
    expect(link?.getAttribute('data-href')).toBe('/gym-map?returnTo=%2Fhome&source=onboarding');
  });
});
