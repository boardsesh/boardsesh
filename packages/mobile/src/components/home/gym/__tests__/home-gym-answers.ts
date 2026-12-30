import type { UserBoard } from '@boardsesh/shared-schema';

export const GYM_IDS: Record<string, string> = {
  Blochaus: '11111111-1111-4111-8111-111111111111',
  'Rock Cellar': '22222222-2222-4222-8222-222222222222',
  'My garage': '33333333-3333-4333-8333-333333333333',
};
/** `GetGym` for a gym on the map that somebody else runs. */
export const gymAnswer = (change: Record<string, unknown> = {}) => ({
  gym: { uuid: GYM_IDS.Blochaus, ownerId: 'staff', isPublic: true, isListed: true, ...change },
});
/** Only what `GET_MY_BOARDS` selects: no `gymIsListed`. */
export const wall = (id: string, gym: string | null) =>
  ({
    uuid: id,
    name: id,
    boardType: 'kilter',
    ownerId: 'me',
    gymUuid: gym && GYM_IDS[gym],
    gymName: gym,
    angle: 40,
  }) as unknown as UserBoard;
export const NOTICE = {
  uuid: 'notice-1',
  gymUuid: GYM_IDS.Blochaus,
  body: 'New set on the 12x12, V2 to V8.',
  createdAt: '2026-12-30T09:00:00.000Z',
  expiresAt: '2027-01-13T09:00:00.000Z',
  postedByStaff: true,
  viewerCanRemove: false,
};
export const TODAY = {
  climberCount: 8,
  sendCount: 30,
  windowHours: 24,
  climbers: [
    { id: 'c1', displayName: 'Jun K', avatarUrl: null },
    { id: 'c2', displayName: 'Hana W', avatarUrl: null },
    { id: 'c3', displayName: null, avatarUrl: 'https://example.com/face.jpg' },
  ],
};
export const PICK = {
  position: 0,
  isVisibleToClimbers: true,
  shownToViewer: true,
  board: { uuid: 'wall-1' },
  playlist: { uuid: 'list-1', name: 'House classics' },
};
export const COMP = {
  uuid: 'comp-1',
  gymUuid: GYM_IDS.Blochaus,
  boardUuid: 'wall-1',
  name: 'Winter knockout',
  startsAt: '2027-01-02T18:00:00.000Z',
  status: 'scheduled',
};
export const EMPTY = {
  GetGym: gymAnswer(),
  GymNotice: { gymNotice: null },
  GetGymToday: { gymToday: { climberCount: 0, sendCount: 0, windowHours: 24, climbers: [] } },
  GetGymPicksForHome: { gymPicks: [] },
  GetBoardUpcomingComp: { boardUpcomingComp: null },
};
export const FULL = {
  GetGym: gymAnswer(),
  GymNotice: { gymNotice: NOTICE },
  GetGymToday: { gymToday: TODAY },
  GetGymPicksForHome: { gymPicks: [PICK] },
  GetBoardUpcomingComp: { boardUpcomingComp: COMP },
};
