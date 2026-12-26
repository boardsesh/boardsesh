import { describe, expect, it } from 'vitest';
import {
  CLIMB_LATER_EVENTS,
  climbLaterIntroResolved,
  climbLaterIntroShown,
  climbLaterShelfShown,
  climbLaterShelfTapped,
  climbLaterToggled,
} from '../climb-later-events';

describe('Climb Later Toggled', () => {
  it('carries what was done and where, and nothing that names a climb', () => {
    const tapped = { action: 'added', source: 'video', climbUuid: 'climb-1', boardType: 'kilter' } as const;
    expect(climbLaterToggled(tapped)).toEqual({
      name: CLIMB_LATER_EVENTS.Toggled,
      properties: { action: 'added', source: 'video' },
    });
  });
});

describe('the Climb later shelf', () => {
  it('counts the climbs that fit, and names none of them', () => {
    const shown = { climbs: 12, boardName: 'kilter' };
    expect(climbLaterShelfShown(shown)).toEqual({ name: 'Climb Later Shelf Shown', properties: { climbs: 12 } });
  });

  it('says which card was opened by its place only', () => {
    const tapped = { target: 'climb', position: 2, climbUuid: 'climb-1' } as const;
    expect(climbLaterShelfTapped(tapped)).toEqual({
      name: 'Climb Later Shelf Tapped',
      properties: { target: 'climb', position: 2 },
    });
    expect(climbLaterShelfTapped({ target: 'hide', position: null }).properties).toEqual({
      target: 'hide',
      position: null,
    });
  });
});

describe('the introduction to Climb later', () => {
  it('says what number it gave, and what came of it', () => {
    expect(climbLaterIntroShown({ favorites: 'counted', climbs: 23 })).toEqual({
      name: 'Climb Later Intro Shown',
      properties: { favorites: 'counted', climbs: 23 },
    });
    expect(climbLaterIntroShown({ favorites: 'unknown', climbs: null }).properties).toEqual({
      favorites: 'unknown',
      climbs: null,
    });
    expect(climbLaterIntroResolved('see_list')).toEqual({
      name: 'Climb Later Intro Resolved',
      properties: { choice: 'see_list' },
    });
  });
});
