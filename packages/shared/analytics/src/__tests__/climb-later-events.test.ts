import { describe, expect, it } from 'vitest';
import { CLIMB_LATER_EVENTS, climbLaterToggled } from '../climb-later-events';

describe('Climb Later Toggled', () => {
  it('carries what was done and where, and nothing that names a climb', () => {
    const tapped = { action: 'added', source: 'video', climbUuid: 'climb-1', boardType: 'kilter' } as const;
    expect(climbLaterToggled(tapped)).toEqual({
      name: CLIMB_LATER_EVENTS.Toggled,
      properties: { action: 'added', source: 'video' },
    });
  });
});
