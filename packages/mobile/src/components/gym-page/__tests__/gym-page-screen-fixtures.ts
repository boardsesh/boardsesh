import type { Gym, UserBoard } from '@boardsesh/shared-schema';

// The gym and boards the gym page screen test renders by default.

export function makeGym(overrides: Partial<Gym> = {}): Gym {
  return {
    uuid: 'gym-uuid-1',
    slug: 'crux',
    ownerId: 'owner-1',
    ownerDisplayName: 'Sam',
    name: 'Crux',
    address: '1 Crag St',
    isPublic: true,
    isFollowedByMe: false,
    myRole: null,
    canEdit: false,
    canClaim: true,
    listingState: 'CLIMBER_LISTED',
    hours: null,
    website: null,
    contactPhone: null,
    contactEmail: null,
    ...overrides,
  } as unknown as Gym;
}

export function makeBoard(uuid: string, name: string): UserBoard {
  return {
    uuid,
    name,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    ownerId: 'someone',
    gymName: 'Crux',
  } as unknown as UserBoard;
}
