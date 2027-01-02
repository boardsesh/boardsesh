// Every gym screen is registered twice: on the root stack and, as a one-line
// re-export, in the board picker's modal stack. A root route pushed from inside
// the picker is presented as a second sheet (expo-router presents a route with
// no `presentation` as a modal when a modal sits under it), so each opener has
// to pick the copy in the stack it stands in.
import { describe, expect, it } from 'vitest';
import {
  gymAnalyticsHref,
  gymBeaconsHref,
  gymEditHref,
  gymMapHref,
  gymNoticeHref,
  gymPageHref,
} from '../gym-page-route';

describe('the gym screens per stack', () => {
  it('opens the map, the page, the editor and the insights inside the picker', () => {
    expect(gymMapHref('boards', { from: 'picker' })).toEqual({ pathname: '/boards/gyms', params: { from: 'picker' } });
    expect(gymPageHref('gym-1', 'boards')).toEqual({ pathname: '/boards/gym/[gym]', params: { gym: 'gym-1' } });
    expect(gymEditHref('gym-1', 'boards')).toEqual({ pathname: '/boards/gyms/edit', params: { gymUuid: 'gym-1' } });
    expect(gymAnalyticsHref('gym-1', 'boards')).toEqual({
      pathname: '/boards/gyms/analytics',
      params: { gymUuid: 'gym-1' },
    });
  });

  it('opens the notice composer in the stack its opener is in', () => {
    const params = { gymUuid: 'gym-1' };
    expect(gymNoticeHref('gym-1', 'root')).toEqual({ pathname: '/gyms/notice', params });
    expect(gymNoticeHref('gym-1', 'boards')).toEqual({ pathname: '/boards/gyms/notice', params });
    expect(gymNoticeHref('gym-1', 'gym-map')).toEqual({ pathname: '/gym-map/notice', params });
  });

  it('opens the gym’s beacons in the stack their opener is in', () => {
    const params = { gymUuid: 'gym-1' };
    expect(gymBeaconsHref('gym-1', 'root')).toEqual({ pathname: '/gyms/beacons', params });
    expect(gymBeaconsHref('gym-1', 'boards')).toEqual({ pathname: '/boards/gyms/beacons', params });
    expect(gymBeaconsHref('gym-1', 'gym-map')).toEqual({ pathname: '/gym-map/beacons', params });
  });

  it('opens the root copies from the root stack', () => {
    expect(gymMapHref('root')).toEqual({ pathname: '/gyms', params: {} });
    expect(gymPageHref('gym-1', 'root')).toEqual({ pathname: '/gyms/[gym]', params: { gym: 'gym-1' } });
    expect(gymEditHref('gym-1', 'root')).toEqual({ pathname: '/gyms/edit', params: { gymUuid: 'gym-1' } });
    expect(gymAnalyticsHref('gym-1', 'root')).toEqual({ pathname: '/gyms/analytics', params: { gymUuid: 'gym-1' } });
  });
});
