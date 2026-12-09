import { describe, expect, it } from 'vitest';
import { resolveTickBoardContext } from '../tick-context';

const original = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
const homewall = { boardType: 'kilter', layoutId: 8, compatibleSizeIds: [17, 25] };

describe('resolveTickBoardContext', () => {
  it('uses the climb identity even when a queue button passes the active board', () => {
    expect(resolveTickBoardContext(homewall, original, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 8,
      joinsSession: false,
    });
  });
  it('does not turn a render fallback into a physical board', () => {
    expect(resolveTickBoardContext(homewall, { ...original, layoutId: 8, sizeId: 17 }, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 8,
      joinsSession: false,
    });
  });
  it('keeps a compatible wall and rejects same-layout size mismatches', () => {
    const climb = { boardType: 'kilter', layoutId: 1, compatibleSizeIds: [10] };
    expect(resolveTickBoardContext(climb, original, original, 942)).toEqual({
      ...original,
      boardId: 942,
      joinsSession: true,
    });
    expect(resolveTickBoardContext({ ...climb, compatibleSizeIds: [7] }, original, original, 942)).toEqual({
      boardName: 'kilter',
      layoutId: 1,
      joinsSession: true,
    });
  });
  it('keeps the session when there is no active board to compare with', () => {
    expect(resolveTickBoardContext(homewall, original, null, null)).toMatchObject({ joinsSession: true });
  });
});

// Where a tick from each kind of board lands (#8510). The climber stands at the
// gym's Original; the Homewall and one spray wall share the room with it.
describe('resolveTickBoardContext by where the board is', () => {
  const gymOriginal = { ...original, uuid: 'gym-original' };
  const reachableConfigKeys = new Set(['kilter:8', 'spray:4400']);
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
  const options = { reachableConfigKeys, wallUuidFor };

  it.each([
    {
      board: 'the active board',
      climb: { boardType: 'kilter', layoutId: 1, compatibleSizeIds: [10] },
      expected: { ...original, boardUuid: 'gym-original', boardId: 942, joinsSession: true },
    },
    {
      board: 'another wall at this gym',
      climb: homewall,
      expected: { boardName: 'kilter', layoutId: 8, joinsSession: true },
    },
    {
      board: 'a board in another building',
      climb: { boardType: 'tension', layoutId: 9 },
      expected: { boardName: 'tension', layoutId: 9, joinsSession: false },
    },
    {
      board: 'a listed spray wall elsewhere',
      climb: { boardType: 'spray', layoutId: 4200, compatibleSizeIds: [4200] },
      expected: { boardName: 'spray', layoutId: 4200, boardUuid: 'listed-wall', joinsSession: false },
    },
    {
      board: 'an unlisted spray wall elsewhere',
      climb: { boardType: 'spray', layoutId: 4300, compatibleSizeIds: [4300] },
      expected: { boardName: 'spray', layoutId: 4300, boardUuid: 'unlisted-wall', joinsSession: false },
    },
    {
      board: 'a spray wall at this gym',
      climb: { boardType: 'spray', layoutId: 4400, compatibleSizeIds: [4400] },
      expected: { boardName: 'spray', layoutId: 4400, boardUuid: 'gym-spray-wall', joinsSession: true },
    },
    {
      board: 'a spray wall the app has not loaded',
      climb: { boardType: 'spray', layoutId: 4500, compatibleSizeIds: [4500] },
      expected: { boardName: 'spray', layoutId: 4500, joinsSession: false },
    },
  ])('a tick on $board', ({ climb, expected }) => {
    expect(resolveTickBoardContext(climb, original, gymOriginal, 942, options)).toEqual(expected);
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
      joinsSession: true,
    });
  });
});
