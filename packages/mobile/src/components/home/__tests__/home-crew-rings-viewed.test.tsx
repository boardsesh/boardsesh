// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const home = vi.hoisted(() => ({ hasRoom: true, track: vi.fn() }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/analytics', () => ({ track: home.track }));
vi.mock('../../../lib/crew-rings-memory', () => ({ markCrewRingOpened: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../live-sessions/use-open-live-session', () => ({ useOpenLiveSession: () => vi.fn() }));
vi.mock('../../video-player/open-video', () => ({ openVideo: vi.fn() }));
vi.mock('../CrewRingsRow', () => ({ CrewRingsRow: () => null }));
vi.mock('../use-rings-after-watching', () => ({ useRingsAfterWatching: () => vi.fn() }));
vi.mock('../use-rings-room', () => ({ useRingsRoom: () => home.hasRoom }));
vi.mock('../use-crew-rings', () => {
  const rings = [{ kind: 'live', userId: 'maya' }];
  return { useCrewRings: () => ({ viewerId: 'me', rings, isHoldingPlace: false, outcome: 'answered' }) };
});

import { HomeCrewRingsSection } from '../HomeCrewRingsSection';

it.each([
  ['loaded', true],
  ['withheld', false],
])('counts the rings that were found as %s', (state, hasRoom) => {
  home.hasRoom = hasRoom;
  render(<HomeCrewRingsSection />);
  expect(home.track).toHaveBeenLastCalledWith(
    'Live Sessions Shelf Viewed',
    expect.objectContaining({ surface: 'home_rings', state, count: 1, live_count: 1 }),
  );
});
