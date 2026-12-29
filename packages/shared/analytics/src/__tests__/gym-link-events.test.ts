import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import { GYM_LINK_EVENTS, gymLinkTapped } from '../gym-link-events';

describe('gymLinkTapped', () => {
  it('builds the event with its surface and nothing else', () => {
    expect(gymLinkTapped('climbs_place_row')).toEqual({
      name: 'Gym Link Tapped',
      properties: { surface: 'climbs_place_row' },
    });
  });

  it('shares no name with the cross-platform catalog', () => {
    expect(new Set<string>(Object.values(SHARED_EVENTS)).has(GYM_LINK_EVENTS.Tapped)).toBe(false);
  });

  it('is exported from the package index', () => {
    expect(analytics.gymLinkTapped).toBe(gymLinkTapped);
  });
});
