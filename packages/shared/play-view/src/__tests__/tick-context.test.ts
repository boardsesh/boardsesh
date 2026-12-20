import { describe, expect, it } from 'vitest';
import { resolveTickBoardContext, type BoardPlaceRecord } from '../tick-context';

const original = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
const homewall = { boardType: 'kilter', layoutId: 8, compatibleSizeIds: [17, 25] };

describe('resolveTickBoardContext', () => {
  it('uses the climb identity even when a queue button passes the active board', () => {
    expect(resolveTickBoardContext(homewall, original, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 8,
      sessionPlace: 'unknown',
    });
  });
  it('does not turn a render fallback into a physical board', () => {
    expect(resolveTickBoardContext(homewall, { ...original, layoutId: 8, sizeId: 17 }, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 8,
      sessionPlace: 'unknown',
    });
  });
  it('keeps a compatible wall and rejects same-layout size mismatches', () => {
    const climb = { boardType: 'kilter', layoutId: 1, compatibleSizeIds: [10] };
    expect(resolveTickBoardContext(climb, original, original, 942)).toEqual({
      ...original,
      boardId: 942,
      sessionPlace: 'here',
    });
    expect(resolveTickBoardContext({ ...climb, compatibleSizeIds: [7] }, original, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 1,
      sessionPlace: 'here',
    });
  });
  it('keeps the session when there is no active board to compare with', () => {
    expect(resolveTickBoardContext(homewall, original, null, null)).toMatchObject({ sessionPlace: 'unknown' });
  });
});

// Where a tick from each kind of board lands (#8510). The climber stands at gym
// A's Original. A tick leaves the session only when its board is KNOWN to be
// somewhere else: the gym's listing leaves out its unlisted walls (most spray
// walls), so a board missing from it may still be in this room.
describe('resolveTickBoardContext by where the board is', () => {
  const VIEWER = 'climber-1';
  const gymOriginal = { ...original, uuid: 'gym-original', gymUuid: 'gym-a', ownerId: 'system' };
  // The Homewall is the one other wall gym A lists to this climber.
  const reachableConfigKeys = new Set(['kilter:8']);
  // What the app holds for each board model: spray walls' own records, and the
  // climber's own and followed boards.
  const records = new Map<string, BoardPlaceRecord[]>([
    ['spray:4200', [{ gymUuid: 'gym-b', ownerId: 'gym-b-owner' }]],
    ['spray:4300', [{ gymUuid: 'gym-b', ownerId: 'gym-b-owner' }]],
    ['spray:4400', [{ gymUuid: 'gym-a', ownerId: 'gym-a-setter' }]],
    ['spray:4600', [{ gymUuid: null, ownerId: VIEWER }]],
    ['spray:4700', [{ gymUuid: null, ownerId: 'friend' }]],
    ['tension:9', [{ gymUuid: null, ownerId: VIEWER }]],
    [
      'tension:10',
      [
        { gymUuid: null, ownerId: VIEWER },
        { gymUuid: 'gym-a', ownerId: 'gym-a-setter' },
      ],
    ],
    ['moonboard:2', [{ gymUuid: undefined, ownerId: VIEWER }]],
    ['kilter:12', [{ gymUuid: 'gym-b', ownerId: 'gym-b-owner' }]],
  ]);
  const boardRecordsFor = (boardName: string, layoutId: number) => records.get(`${boardName}:${layoutId}`) ?? [];
  // The registry knows these walls. The client cannot tell a listed wall from an
  // unlisted one, so it names the wall either way and the server decides
  // whether it needed the capability.
  const wallUuids = new Map([
    [4200, 'listed-wall'],
    [4300, 'unlisted-wall'],
    [4400, 'gym-spray-wall'],
  ]);
  const wallUuidFor = (boardName: string, layoutId: number) =>
    boardName === 'spray' ? wallUuids.get(layoutId) : undefined;
  // The listing has loaded: the Homewall is all of gym A this climber may see.
  const options = { reachableConfigKeys, listingKnown: true, boardRecordsFor, viewerUserId: VIEWER, wallUuidFor };

  it.each([
    {
      board: 'the active board',
      climb: { boardType: 'kilter', layoutId: 1, compatibleSizeIds: [10] },
      expected: { ...original, boardUuid: 'gym-original', boardId: 942, sessionPlace: 'here' },
    },
    {
      board: 'another wall the gym lists',
      climb: homewall,
      expected: { boardName: 'kilter', layoutId: 8, sessionPlace: 'here' },
    },
    {
      board: 'an unlisted spray wall at this gym, which the listing hides',
      climb: { boardType: 'spray', layoutId: 4400, compatibleSizeIds: [4400] },
      expected: { boardName: 'spray', layoutId: 4400, boardUuid: 'gym-spray-wall', sessionPlace: 'here' },
    },
    {
      board: 'a listed spray wall at another gym',
      climb: { boardType: 'spray', layoutId: 4200, compatibleSizeIds: [4200] },
      expected: { boardName: 'spray', layoutId: 4200, boardUuid: 'listed-wall', sessionPlace: 'elsewhere' },
    },
    {
      board: 'an unlisted spray wall at another gym',
      climb: { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] },
      expected: { boardName: 'spray', layoutId: 4300, boardUuid: 'unlisted-wall', sessionPlace: 'elsewhere' },
    },
    {
      board: 'the climber’s own spray wall at no gym',
      climb: { boardType: 'spray', layoutId: 4600, compatibleSizeIds: [4600] },
      expected: { boardName: 'spray', layoutId: 4600, sessionPlace: 'elsewhere' },
    },
    {
      board: 'the climber’s own home board',
      climb: { boardType: 'tension', layoutId: 9 },
      expected: { boardName: 'tension', layoutId: 9, sessionPlace: 'elsewhere' },
    },
    // Someone else's wall with no gym shown may be at a private gym whose place
    // its owner hid, so it proves nothing.
    {
      board: 'a friend’s spray wall whose place is hidden',
      climb: { boardType: 'spray', layoutId: 4700, compatibleSizeIds: [4700] },
      expected: { boardName: 'spray', layoutId: 4700, sessionPlace: 'unknown' },
    },
    {
      board: 'a model the climber has at home and follows at this gym',
      climb: { boardType: 'tension', layoutId: 10 },
      expected: { boardName: 'tension', layoutId: 10, sessionPlace: 'here' },
    },
    // An unlisted Kilter, Tension or MoonBoard at this gym looks the same as one
    // in another building when the climber has no board of that model.
    // Another gym's board of a model is not the one the climber was on: this
    // gym may have one the listing hides.
    {
      board: 'a model the climber only follows at another gym',
      climb: { boardType: 'kilter', layoutId: 12 },
      expected: { boardName: 'kilter', layoutId: 12, sessionPlace: 'unknown' },
    },
    {
      board: 'a model the app has no record of',
      climb: { boardType: 'tension', layoutId: 11 },
      expected: { boardName: 'tension', layoutId: 11, sessionPlace: 'unknown' },
    },
    {
      board: 'a board whose stored record predates its gym field',
      climb: { boardType: 'moonboard', layoutId: 2 },
      expected: { boardName: 'moonboard', layoutId: 2, sessionPlace: 'unknown' },
    },
  ])('a tick on $board', ({ climb, expected }) => {
    expect(resolveTickBoardContext(climb, original, gymOriginal, 942, options)).toEqual(expected);
  });

  it('believes "no gym" only on a board it knows is the climber’s own', () => {
    const ownHomeBoard = { boardType: 'tension', layoutId: 9 };

    expect(
      resolveTickBoardContext(ownHomeBoard, original, gymOriginal, 942, { ...options, viewerUserId: null }),
    ).toMatchObject({ sessionPlace: 'unknown' });
  });

  // The listing is a plain network read: it can land after the sheet opened, fail
  // (its rate limit is shared with presence polls), or come back without the
  // active board (a private gym answers nothing). Until it has loaded, a Kilter
  // at this gym may just not be listed yet.
  describe('before the gym’s listing has loaded', () => {
    const notLoaded = { ...options, reachableConfigKeys: new Set<string>(), listingKnown: false };

    it.each([
      { board: 'the climber’s own home board', climb: { boardType: 'tension', layoutId: 9 } },
      { board: 'a wall the listing will hold', climb: homewall },
    ])('keeps the session for $board', ({ climb }) => {
      expect(resolveTickBoardContext(climb, original, gymOriginal, 942, notLoaded)).toMatchObject({
        sessionPlace: 'unknown',
      });
    });

    it('takes a listing nobody said had loaded as not loaded', () => {
      const unsaid = { reachableConfigKeys, boardRecordsFor, viewerUserId: VIEWER };

      expect(
        resolveTickBoardContext({ boardType: 'tension', layoutId: 9 }, original, gymOriginal, 942, unsaid),
      ).toMatchObject({ sessionPlace: 'unknown' });
    });

    it('still drops a spray wall its own record puts at another gym', () => {
      const gymBWall = { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] };

      expect(resolveTickBoardContext(gymBWall, original, gymOriginal, 942, notLoaded)).toMatchObject({
        sessionPlace: 'elsewhere',
      });
    });
  });

  describe('when the active board is at no gym', () => {
    const homeKilter = { ...original, uuid: 'home-kilter', gymUuid: null, ownerId: VIEWER };

    it('keeps the session for another board at no gym: the two may share a garage', () => {
      const ownSprayWall = { boardType: 'spray', layoutId: 4600, compatibleSizeIds: [4600] };

      expect(resolveTickBoardContext(ownSprayWall, original, homeKilter, null, options)).toMatchObject({
        sessionPlace: 'unknown',
      });
    });

    it('drops it for a wall at a gym', () => {
      const gymBWall = { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] };

      expect(resolveTickBoardContext(gymBWall, original, homeKilter, null, options)).toMatchObject({
        sessionPlace: 'elsewhere',
      });
    });

    it('keeps it when the board it is on is somebody else’s, whose place may be hidden', () => {
      const friendsKilter = { ...homeKilter, ownerId: 'friend' };
      const gymBWall = { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] };

      expect(resolveTickBoardContext(gymBWall, original, friendsKilter, null, options)).toMatchObject({
        sessionPlace: 'unknown',
      });
    });
  });

  // Known limitation, not a goal: the registry is the only place the client
  // learns a wall's uuid, so a wall it has not loaded yet (offline, or a tick
  // saved before the fetch lands) cannot name itself, and an unlisted wall then
  // refuses the tick. The saver asks for the wall and re-reads it when it lands.
  it('cannot name or place a spray wall the app has not loaded yet', () => {
    const climb = { boardType: 'spray', layoutId: 4500, compatibleSizeIds: [4500] };

    expect(resolveTickBoardContext(climb, original, gymOriginal, 942, options)).toEqual({
      boardName: 'spray',
      layoutId: 4500,
      sessionPlace: 'unknown',
    });
  });

  it('names the active wall, not the registry, when the active board is the spray wall', () => {
    const activeSprayWall = { uuid: 'active-spray', boardName: 'spray', layoutId: 4200, sizeId: 4200, setIds: '1' };
    const climb = { boardType: 'spray', layoutId: 4200, compatibleSizeIds: [4200] };

    expect(resolveTickBoardContext(climb, original, activeSprayWall, null, options)).toEqual({
      boardName: 'spray',
      layoutId: 4200,
      sizeId: 4200,
      setIds: '1',
      boardUuid: 'active-spray',
      sessionPlace: 'here',
    });
  });
});
