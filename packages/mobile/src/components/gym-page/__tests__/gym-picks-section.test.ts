import { describe, expect, it } from 'vitest';
import { buildGymPageItems, deriveGymPageViewModel, type GymPageGym } from '../gym-page-view-model';
import { canRestoreGymPicks, gymPicksSectionFor, type GymPicksSectionInput } from '../gym-picks-section';

function gym(overrides: Partial<GymPageGym> = {}): GymPageGym {
  return {
    ownerId: 'owner-1',
    ownerDisplayName: 'Sam',
    myRole: null,
    canEdit: false,
    canClaim: false,
    isPublic: true,
    listingState: 'RUN_BY_GYM',
    hours: null,
    website: null,
    contactPhone: null,
    contactEmail: null,
    ...overrides,
  };
}

const CLIMBER = { isAuthenticated: true, userId: 'climber-1' };
const OWNER = { isAuthenticated: true, userId: 'owner-1' };
const boards = [{ key: 'a' }];

function section(overrides: Partial<GymPicksSectionInput>) {
  return gymPicksSectionFor({
    pickCount: 2,
    isStaff: false,
    canAuthor: false,
    enabled: true,
    loaded: true,
    dismissed: false,
    ...overrides,
  });
}

describe('gymPicksSectionFor', () => {
  it('shows a climber the picks meant for them', () => {
    expect(section({})).toEqual({ mode: 'climber' });
  });

  it('leaves the section out for a climber with no picks, or one who hid it', () => {
    expect(section({ pickCount: 0 })).toBeNull();
    expect(section({ dismissed: true })).toBeNull();
  });

  it('gives staff who can author the shelf even with no picks, so the + card shows', () => {
    expect(section({ isStaff: true, canAuthor: true, pickCount: 0 })).toEqual({ mode: 'staff', authoring: true });
    expect(section({ isStaff: true, canAuthor: true })).toEqual({ mode: 'staff', authoring: true });
  });

  it('shows staff without the flag their picks, read only, and nothing when there are none', () => {
    expect(section({ isStaff: true })).toEqual({ mode: 'staff', authoring: false });
    expect(section({ isStaff: true, pickCount: 0 })).toBeNull();
  });

  it('ignores a dismissal for staff, who have no ✕', () => {
    expect(section({ isStaff: true, canAuthor: true, dismissed: true })).toEqual({ mode: 'staff', authoring: true });
  });

  it('shows nothing to anyone while the kill switch is on', () => {
    expect(section({ enabled: false })).toBeNull();
    expect(section({ enabled: false, isStaff: true, canAuthor: true })).toBeNull();
  });

  it('stays off until the read answers, and after a first read that failed', () => {
    // An older backend without gymPicks, or no connection: no lone + card for staff.
    expect(section({ loaded: false, pickCount: 0, isStaff: true, canAuthor: true })).toBeNull();
    expect(section({ loaded: false, pickCount: 0 })).toBeNull();
  });
});

describe('buildGymPageItems: New here?', () => {
  it('puts the climber shelf under the name block', () => {
    const model = deriveGymPageViewModel(gym(), CLIMBER);
    const items = buildGymPageItems({
      model,
      boards,
      boardsState: 'ready',
      canReport: false,
      picks: section({}),
    });
    expect(items.map((item) => item.kind)).toEqual(['top', 'gym-picks', 'boardsHeader', 'board']);
    expect(items[1]).toMatchObject({ kind: 'gym-picks', key: 'gym-picks', mode: 'climber' });
  });

  it('draws no section for a climber with no visible picks', () => {
    const model = deriveGymPageViewModel(gym(), CLIMBER);
    const items = buildGymPageItems({
      model,
      boards,
      boardsState: 'ready',
      canReport: false,
      picks: section({ pickCount: 0 }),
    });
    expect(items.some((item) => item.kind === 'gym-picks')).toBe(false);
  });

  it('puts the staff shelf above Start here, with picks or with only the + card', () => {
    const model = deriveGymPageViewModel(gym({ canEdit: true, myRole: 'admin' }), OWNER);
    for (const pickCount of [0, 2]) {
      const items = buildGymPageItems({
        model,
        boards,
        boardsState: 'ready',
        canReport: false,
        picks: section({ isStaff: true, canAuthor: true, pickCount }),
      });
      expect(items.map((item) => item.kind).slice(0, 3)).toEqual(['top', 'gym-picks', 'start']);
      expect(items[1]).toMatchObject({ mode: 'staff', authoring: true });
    }
  });

  it('keeps a claim denial first, then the shelf', () => {
    const model = deriveGymPageViewModel(gym({ listingState: 'CLIMBER_LISTED', canClaim: true }), CLIMBER, null, {
      claimDenied: true,
    });
    const items = buildGymPageItems({ model, boards, boardsState: 'ready', canReport: false, picks: section({}) });
    expect(items.map((item) => item.kind).slice(0, 3)).toEqual(['top', 'claim', 'gym-picks']);
  });

  it('leaves the page as it was when picks are not passed', () => {
    const model = deriveGymPageViewModel(gym(), CLIMBER);
    const items = buildGymPageItems({ model, boards, boardsState: 'ready', canReport: false });
    expect(items.map((item) => item.kind)).toEqual(['top', 'boardsHeader', 'board']);
  });
});

describe('canRestoreGymPicks', () => {
  const hidden = { enabled: true, dismissed: true, isStaff: false, pickCount: 2, climberPickCount: 2 };

  it('offers the row to a climber who hid a shelf with picks in it', () => {
    expect(canRestoreGymPicks(hidden)).toBe(true);
    expect(canRestoreGymPicks({ ...hidden, dismissed: false })).toBe(false);
    expect(canRestoreGymPicks({ ...hidden, pickCount: 0, climberPickCount: 0 })).toBe(false);
    expect(canRestoreGymPicks({ ...hidden, enabled: false })).toBe(false);
  });

  // Staff hide the shelf from Climbs, whose toast points at this menu.
  it('offers it to staff who hid the Climbs shelf, by the picks they get there as a climber', () => {
    expect(canRestoreGymPicks({ ...hidden, isStaff: true })).toBe(true);
    expect(canRestoreGymPicks({ ...hidden, isStaff: true, climberPickCount: 0 })).toBe(false);
    expect(canRestoreGymPicks({ ...hidden, isStaff: true, dismissed: false })).toBe(false);
  });
});
