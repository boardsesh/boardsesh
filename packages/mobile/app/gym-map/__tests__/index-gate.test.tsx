// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const flags = vi.hoisted(() => ({ gymFinderV2: false }));

vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => createElement('a', { 'data-href': href }),
}));
vi.mock('../../../src/components/gym-map/GymMapScreen', () => ({
  GymMapScreen: () => createElement('main', null, 'new map'),
}));
vi.mock('../../../src/lib/gym-map/use-gym-finder-v2', () => ({
  useGymFinderV2: () => flags.gymFinderV2,
}));

import GymMapRoute from '../index';

afterEach(cleanup);

describe('/gym-map behind gym-finder-v2', () => {
  it('sends a link to the old finder while the map is off here', () => {
    flags.gymFinderV2 = false;
    const { container } = render(<GymMapRoute />);
    expect(container.querySelector('a')?.getAttribute('data-href')).toBe('/gyms');
    expect(container.textContent).toBe('');
  });

  it('opens the full-screen map when it is on', () => {
    flags.gymFinderV2 = true;
    expect(render(<GymMapRoute />).container.textContent).toBe('new map');
  });

  it('keeps the screen it opened with when the flag changes later', () => {
    flags.gymFinderV2 = true;
    const { container, rerender } = render(<GymMapRoute />);
    flags.gymFinderV2 = false;
    rerender(<GymMapRoute />);
    expect(container.textContent).toBe('new map');
  });
});
