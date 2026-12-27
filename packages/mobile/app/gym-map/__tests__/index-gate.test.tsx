// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const env = vi.hoisted(() => ({ fullScreenMap: false }));

vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => createElement('a', { 'data-href': href }),
}));
vi.mock('../../../src/components/gym-map/GymMapScreen', () => ({
  GymMapScreen: () => createElement('main', null, 'new map'),
}));
vi.mock('../../../src/lib/gym-map/use-full-screen-gym-map', () => ({
  useFullScreenGymMap: () => env.fullScreenMap,
}));

import GymMapRoute from '../index';

afterEach(cleanup);

describe('/gym-map', () => {
  it('sends a link to the old finder where the map is not served (Android, web)', () => {
    env.fullScreenMap = false;
    const { container } = render(<GymMapRoute />);
    expect(container.querySelector('a')?.getAttribute('data-href')).toBe('/gyms');
    expect(container.textContent).toBe('');
  });

  it('opens the full-screen map on iOS', () => {
    env.fullScreenMap = true;
    expect(render(<GymMapRoute />).container.textContent).toBe('new map');
  });
});
