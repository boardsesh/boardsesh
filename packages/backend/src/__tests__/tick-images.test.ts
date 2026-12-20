import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { getQuantumBundledGeometry } from '@boardsesh/board-constants/quantum';
import * as schema from '@boardsesh/db/schema';
import { db, type Database } from '../db/client';
import {
  MAX_TICK_IMAGE_IDS,
  isClimbStillRenderable,
  loadRenderableClimb,
  resolveTickImages,
  type TickImageInputs,
  type TickImageResolution,
} from '../services/public-api/tick-images';

// Frames copied from real catalogue rows, so a climb is only ever unrenderable
// for the reason a test names.
const KILTER_FRAMES = 'p1113r15p1131r15p1144r15p1165r15p1178r15p1198r12p1200r12p1234r13';
const TENSION_FRAMES = 'p561r6p685r8p699r6p704r5p711r7p712r8p722r6p724r6';
const MOONBOARD_FRAMES = 'p50r42p82r43p107r43p139r43p159r43p194r44';
const WOODS_FRAMES = 'p6r3p97r2p336r2p394r2p560r2p616r4p679r4p732r1p844r1';
const QUANTUM_FRAMES = getQuantumBundledGeometry(9101, 9201)!
  .placements.slice(0, 3)
  .map((placement, index) => `p${placement.placementId}r${[12, 13, 14][index]}`)
  .join('');

let climberId: string;
let otherClimberId: string;
let tensionBoardId: number;
let climbs: {
  kilter: string;
  tension: string;
  moonboard: string;
  ownDraft: string;
  othersUnlisted: string;
  spray: string;
  woodsSized: string;
  woodsUnsized: string;
  woodsEmptySizes: string;
  canonical: string;
  mergedAway: string;
  aliasToDraft: string;
  aliasToSpray: string;
  gone: string;
};

type TickFixture = {
  climbUuid: string;
  boardType: string;
  userId?: string;
  isMirror?: boolean;
  boardId?: number;
  angle?: number;
};

async function insertTick({
  climbUuid,
  boardType,
  userId = climberId,
  isMirror = false,
  boardId,
  angle = 40,
}: TickFixture) {
  const uuid = randomUUID();
  await db.insert(schema.boardseshTicks).values({
    uuid,
    userId,
    boardType,
    climbUuid,
    angle,
    isMirror,
    boardId,
    status: 'send',
    climbedAt: '2026-11-01T10:00:00Z',
  });
  return uuid;
}

function inputsOf(resolution: TickImageResolution | undefined): TickImageInputs {
  if (!resolution || !('inputs' in resolution)) {
    throw new Error(`Expected render inputs, got ${JSON.stringify(resolution)}`);
  }
  return resolution.inputs;
}

async function resolveOne(tickId: string, preset: 'thumbnail' | 'board' | 'card' = 'board') {
  const [resolution] = await resolveTickImages(climberId, [tickId], preset);
  return resolution;
}

async function insertQuantumClimb(
  overrides: Partial<
    Pick<typeof schema.boardClimbs.$inferInsert, 'isListed' | 'isBoardseshAuthored' | 'userId' | 'layoutId'>
  > = {},
): Promise<string> {
  const uuid = randomUUID();
  await db.insert(schema.boardClimbs).values({
    uuid,
    boardType: 'quantum',
    layoutId: 9101,
    name: 'Quantum supplier climb',
    frames: QUANTUM_FRAMES,
    compatibleSizeIds: [9201],
    requiredSetIds: [1],
    isDraft: false,
    isListed: true,
    isBoardseshAuthored: false,
    userId: null,
    controllerRouteUuid: randomUUID(),
    ...overrides,
  });
  return uuid;
}

/** A Woods board the climber owns, at the given size (1 is the 8x10, 2 the 12x12). */
async function insertWoodsBoard(sizeId: number): Promise<number> {
  const boardUuid = randomUUID();
  const [board] = await db
    .insert(schema.userBoards)
    .values({
      uuid: boardUuid,
      slug: boardUuid,
      name: `Woods ${sizeId}`,
      ownerId: climberId,
      boardType: 'woods',
      layoutId: 1,
      sizeId,
      setIds: '1',
      isPublic: true,
    })
    .returning();
  return board.id;
}

/**
 * `db`, with every `select` made inside its transactions counted. Every read
 * `resolveTickImages` makes goes through its transaction, so this is its query count.
 */
function countingDatabase(): { database: Database; selects: () => number } {
  let selectCount = 0;
  const countSelects = <Executor extends object>(executor: Executor): Executor =>
    new Proxy(executor, {
      get(target, property) {
        const member: unknown = Reflect.get(target, property);
        if (typeof member !== 'function') {
          return member;
        }
        if (property !== 'select') {
          return member.bind(target);
        }
        return (...args: unknown[]) => {
          selectCount += 1;
          return member.apply(target, args);
        };
      },
    });
  const database = new Proxy(db, {
    get(target, property) {
      if (property !== 'transaction') {
        const member: unknown = Reflect.get(target, property);
        return typeof member === 'function' ? member.bind(target) : member;
      }
      const transaction: Database['transaction'] = (work, config) =>
        target.transaction((inner) => work(countSelects(inner)), config);
      return transaction;
    },
  });
  return { database, selects: () => selectCount };
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  climberId = randomUUID();
  otherClimberId = randomUUID();
  climbs = {
    kilter: randomUUID(),
    tension: randomUUID(),
    moonboard: randomUUID(),
    ownDraft: randomUUID(),
    othersUnlisted: randomUUID(),
    spray: randomUUID(),
    woodsSized: randomUUID(),
    woodsUnsized: randomUUID(),
    woodsEmptySizes: randomUUID(),
    canonical: randomUUID(),
    mergedAway: randomUUID(),
    aliasToDraft: randomUUID(),
    aliasToSpray: randomUUID(),
    gone: randomUUID(),
  };
  await db.insert(schema.users).values([
    { id: climberId, email: `${climberId}@tick-images.test` },
    { id: otherClimberId, email: `${otherClimberId}@tick-images.test` },
  ]);
  const boardUuid = randomUUID();
  const [tensionBoard] = await db
    .insert(schema.userBoards)
    .values({
      uuid: boardUuid,
      slug: boardUuid,
      name: 'Tension fixture',
      ownerId: climberId,
      boardType: 'tension',
      layoutId: 10,
      sizeId: 6,
      setIds: '12,13',
      isPublic: true,
    })
    .returning();
  tensionBoardId = tensionBoard.id;

  const kilter = {
    boardType: 'kilter',
    layoutId: 1,
    frames: KILTER_FRAMES,
    compatibleSizeIds: [7, 8, 10],
    requiredSetIds: [1],
  };
  await db.insert(schema.boardClimbs).values([
    { uuid: climbs.kilter, ...kilter, name: 'Floats Your Boat', isListed: true },
    {
      uuid: climbs.tension,
      boardType: 'tension',
      layoutId: 10,
      frames: TENSION_FRAMES,
      compatibleSizeIds: [6, 8, 10],
      requiredSetIds: [13],
      name: 'Masquerade',
      isListed: true,
    },
    { uuid: climbs.moonboard, boardType: 'moonboard', layoutId: 2, frames: MOONBOARD_FRAMES, name: 'An easy problem' },
    { uuid: climbs.ownDraft, ...kilter, name: 'My draft', isDraft: true, userId: climberId },
    {
      uuid: climbs.othersUnlisted,
      ...kilter,
      name: 'Unlisted but published',
      isDraft: false,
      isListed: false,
      isHidden: true,
      userId: otherClimberId,
    },
    { uuid: climbs.spray, boardType: 'spray', layoutId: 900_001, frames: 'p1r42p2r43', name: 'Spray line' },
    { uuid: climbs.woodsSized, boardType: 'woods', layoutId: 1, frames: WOODS_FRAMES, compatibleSizeIds: [2] },
    { uuid: climbs.woodsUnsized, boardType: 'woods', layoutId: 1, frames: WOODS_FRAMES, compatibleSizeIds: null },
    { uuid: climbs.woodsEmptySizes, boardType: 'woods', layoutId: 1, frames: WOODS_FRAMES, compatibleSizeIds: [] },
    { uuid: climbs.canonical, ...kilter, name: 'Canonical climb' },
  ]);
  await db.insert(schema.boardClimbAliases).values([
    { boardType: 'kilter', aliasUuid: climbs.mergedAway, canonicalUuid: climbs.canonical, source: 'test' },
    // Merged into a climb that is not drawable: the merge must not launder it.
    { boardType: 'kilter', aliasUuid: climbs.aliasToDraft, canonicalUuid: climbs.ownDraft, source: 'test' },
    { boardType: 'spray', aliasUuid: climbs.aliasToSpray, canonicalUuid: climbs.spray, source: 'test' },
  ]);
  await db.insert(schema.boardClimbStats).values({
    boardType: 'kilter',
    climbUuid: climbs.kilter,
    angle: 40,
    displayDifficulty: 16,
  });
});

describe('resolveTickImages', () => {
  it("draws the climber's own tick and never another climber's", async () => {
    const own = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter' });
    const theirs = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter', userId: otherClimberId });

    const resolutions = await resolveTickImages(climberId, [own, theirs, 'no-such-tick', 'not a tick id!'], 'board');

    expect(resolutions.map((resolution) => resolution.tickId)).toEqual([own, theirs, 'no-such-tick', 'not a tick id!']);
    const inputs = inputsOf(resolutions[0]);
    expect(inputs).toMatchObject({ climbUuid: climbs.kilter, angle: 40, card: null });
    expect(inputs.climb).toMatchObject({ boardName: 'kilter', layoutId: 1, frames: KILTER_FRAMES, mirrored: false });
    expect(inputs.climb.setIds).toEqual([...inputs.climb.setIds].sort((first, second) => first - second));
    // Someone else's tick reads exactly like an id that does not exist.
    expect(resolutions.slice(1)).toEqual([
      { tickId: theirs, unavailable: 'not_found' },
      { tickId: 'no-such-tick', unavailable: 'not_found' },
      { tickId: 'not a tick id!', unavailable: 'not_found' },
    ]);
  });

  it("refuses the climber's own draft but draws another climber's unlisted, hidden climb", async () => {
    const draft = await insertTick({ climbUuid: climbs.ownDraft, boardType: 'kilter' });
    const unlisted = await insertTick({ climbUuid: climbs.othersUnlisted, boardType: 'kilter' });

    const [draftResolution, unlistedResolution] = await resolveTickImages(climberId, [draft, unlisted], 'thumbnail');

    expect(draftResolution).toEqual({ tickId: draft, unavailable: 'not_renderable' });
    expect(inputsOf(unlistedResolution).climbUuid).toBe(climbs.othersUnlisted);
  });

  it('refuses a spray wall climb', async () => {
    const tick = await insertTick({ climbUuid: climbs.spray, boardType: 'spray' });
    expect(await resolveOne(tick)).toEqual({ tickId: tick, unavailable: 'not_renderable' });
  });

  it('draws a merged climb as the climb it was merged into', async () => {
    const tick = await insertTick({ climbUuid: climbs.mergedAway, boardType: 'kilter' });
    const inputs = inputsOf(await resolveOne(tick));
    expect(inputs.climbUuid).toBe(climbs.canonical);
    expect(inputs.climb.frames).toBe(KILTER_FRAMES);
  });

  it('refuses a tick whose climb row is gone', async () => {
    const tick = await insertTick({ climbUuid: climbs.gone, boardType: 'kilter' });
    expect(await resolveOne(tick)).toEqual({ tickId: tick, unavailable: 'not_renderable' });
  });

  it('refuses a Woods climb with no known size rather than guessing a board', async () => {
    const unsized = await insertTick({ climbUuid: climbs.woodsUnsized, boardType: 'woods' });
    const sized = await insertTick({ climbUuid: climbs.woodsSized, boardType: 'woods' });

    const [unsizedResolution, sizedResolution] = await resolveTickImages(climberId, [unsized, sized], 'board');

    expect(unsizedResolution).toEqual({ tickId: unsized, unavailable: 'not_renderable' });
    // The same frames on a climb with a known size do draw, so the refusal above is the size.
    expect(inputsOf(sizedResolution).climb).toMatchObject({ boardName: 'woods', sizeId: 2 });
  });

  it('mirrors only on boards that mirror', async () => {
    const kilterMirrored = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter', isMirror: true });
    const tensionMirrored = await insertTick({
      climbUuid: climbs.tension,
      boardType: 'tension',
      isMirror: true,
      boardId: tensionBoardId,
    });
    const moonboardMirrored = await insertTick({ climbUuid: climbs.moonboard, boardType: 'moonboard', isMirror: true });

    const [kilter, tension, moonboard] = await resolveTickImages(
      climberId,
      [kilterMirrored, tensionMirrored, moonboardMirrored],
      'board',
    );

    expect(inputsOf(kilter).climb.mirrored).toBe(false);
    // Drawn on the board the tick was logged on.
    expect(inputsOf(tension).climb).toMatchObject({
      boardName: 'tension',
      layoutId: 10,
      sizeId: 6,
      setIds: [12, 13],
      mirrored: true,
    });
    expect(inputsOf(moonboard).climb).toMatchObject({ boardName: 'moonboard', layoutId: 2, mirrored: false });
  });

  it("reads the card's words from the catalogue at the tick's angle", async () => {
    const graded = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter', angle: 40 });
    const ungradedAngle = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter', angle: 50 });

    const [atForty, atFifty] = await resolveTickImages(climberId, [graded, ungradedAngle], 'card');

    expect(inputsOf(atForty).card).toEqual({ name: 'Floats Your Boat', grade: '6a/V3', angle: 40 });
    expect(inputsOf(atFifty).card).toEqual({ name: 'Floats Your Boat', grade: null, angle: 50 });
  });

  it('answers every id in order, repeats included, and refuses more than the bound', async () => {
    const tick = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter' });
    const resolutions = await resolveTickImages(climberId, [tick, 'missing', tick], 'thumbnail');
    expect(resolutions.map((resolution) => resolution.tickId)).toEqual([tick, 'missing', tick]);
    expect(inputsOf(resolutions[2])).toEqual(inputsOf(resolutions[0]));

    const tooMany = Array.from({ length: MAX_TICK_IMAGE_IDS + 1 }, (_, index) => `tick-${index}`);
    await expect(resolveTickImages(climberId, tooMany, 'thumbnail')).rejects.toBeInstanceOf(RangeError);
  });
});

describe('isClimbStillRenderable', () => {
  it('applies the tick rule with no climber', async () => {
    expect(await isClimbStillRenderable(climbs.kilter)).toBe(true);
    expect(await isClimbStillRenderable(climbs.othersUnlisted)).toBe(true);
    expect(await isClimbStillRenderable(climbs.mergedAway)).toBe(true);
    expect(await isClimbStillRenderable(climbs.mergedAway, { boardType: 'kilter' })).toBe(true);
    expect(await isClimbStillRenderable(climbs.ownDraft)).toBe(false);
    expect(await isClimbStillRenderable(climbs.spray)).toBe(false);
    expect(await isClimbStillRenderable(climbs.gone)).toBe(false);
    // Pinned to the wrong board, a climb is not found on it.
    expect(await isClimbStillRenderable(climbs.kilter, { boardType: 'tension' })).toBe(false);
  });

  it('loads a merged climb as its canonical climb, with card words at an angle', async () => {
    expect(await loadRenderableClimb(climbs.mergedAway)).toEqual({
      climbUuid: climbs.canonical,
      boardName: 'kilter',
      layoutId: 1,
      frames: KILTER_FRAMES,
      card: null,
    });
    expect((await loadRenderableClimb(climbs.kilter, { boardType: 'kilter', angle: 40 }))?.card).toEqual({
      name: 'Floats Your Boat',
      grade: '6a/V3',
      angle: 40,
    });
  });
});

describe('partner image catalogue availability', () => {
  it.each([false, null])(
    'withholds a withdrawn Quantum supplier climb with isListed=%s, through aliases too',
    async (isListed) => {
      const climbUuid = await insertQuantumClimb();
      const aliasUuid = randomUUID();
      await db.insert(schema.boardClimbAliases).values({
        boardType: 'quantum',
        aliasUuid,
        canonicalUuid: climbUuid,
        source: 'test',
      });
      const directTick = await insertTick({ climbUuid, boardType: 'quantum' });
      const aliasTick = await insertTick({ climbUuid: aliasUuid, boardType: 'quantum' });
      expect(inputsOf(await resolveOne(directTick)).climbUuid).toBe(climbUuid);
      expect(inputsOf(await resolveOne(aliasTick)).climbUuid).toBe(climbUuid);
      expect(await loadRenderableClimb(aliasUuid, { boardType: 'quantum' })).not.toBeNull();

      // Withdraw without redacting the stored holds: eligibility, not missing art,
      // must prevent both new URLs and existing canonical/alias URLs being served.
      await db.update(schema.boardClimbs).set({ isListed }).where(eq(schema.boardClimbs.uuid, climbUuid));
      expect(await resolveTickImages(climberId, [directTick, aliasTick], 'board')).toEqual([
        { tickId: directTick, unavailable: 'not_renderable' },
        { tickId: aliasTick, unavailable: 'not_renderable' },
      ]);
      for (const uuid of [climbUuid, aliasUuid]) {
        expect(await loadRenderableClimb(uuid, { boardType: 'quantum' })).toBeNull();
        expect(await isClimbStillRenderable(uuid)).toBe(false);
      }
    },
  );

  it('refuses an unreleased Quantum model on the live image URL re-check', async () => {
    const climbUuid = await insertQuantumClimb({ layoutId: 9105 });
    expect(await loadRenderableClimb(climbUuid, { boardType: 'quantum' })).toBeNull();
    expect(await isClimbStillRenderable(climbUuid)).toBe(false);
  });

  it.each([
    { isBoardseshAuthored: true, userId: null },
    { isBoardseshAuthored: false, userId: 'owner' },
  ])('keeps unlisted Quantum authored climbs readable (%j)', async (ownership) => {
    const climbUuid = await insertQuantumClimb({
      isListed: false,
      ...ownership,
      userId: ownership.userId === null ? null : climberId,
    });
    const tick = await insertTick({ climbUuid, boardType: 'quantum' });
    expect(inputsOf(await resolveOne(tick)).climbUuid).toBe(climbUuid);
    expect(await loadRenderableClimb(climbUuid, { boardType: 'quantum' })).not.toBeNull();
  });

  it.each(['kilter', 'moonboard'] as const)('keeps withdrawn %s supplier climbs readable', async (boardType) => {
    const climbUuid = climbs[boardType];
    await db
      .update(schema.boardClimbs)
      .set({
        isListed: false,
        isBoardseshAuthored: false,
        userId: null,
        controllerRouteUuid: randomUUID(),
      })
      .where(eq(schema.boardClimbs.uuid, climbUuid));
    const tick = await insertTick({ climbUuid, boardType });
    expect(inputsOf(await resolveOne(tick)).climbUuid).toBe(climbUuid);
    expect(await loadRenderableClimb(climbUuid, { boardType })).not.toBeNull();
  });
});

describe('resolveTickImages, Woods sizes', () => {
  it('refuses a Woods climb with no size data even when the climber has a Woods board', async () => {
    const eightByTen = await insertWoodsBoard(1);
    await insertWoodsBoard(2);
    const unsizedOnOwnBoard = await insertTick({
      climbUuid: climbs.woodsUnsized,
      boardType: 'woods',
      boardId: eightByTen,
    });
    const emptySizes = await insertTick({ climbUuid: climbs.woodsEmptySizes, boardType: 'woods' });

    expect(await resolveTickImages(climberId, [unsizedOnOwnBoard, emptySizes], 'board')).toEqual([
      { tickId: unsizedOnOwnBoard, unavailable: 'not_renderable' },
      { tickId: emptySizes, unavailable: 'not_renderable' },
    ]);
    expect(await isClimbStillRenderable(climbs.woodsUnsized)).toBe(false);
    expect(await isClimbStillRenderable(climbs.woodsEmptySizes)).toBe(false);
  });

  it("draws a sized Woods climb on the size it fits, never on the climber's other board", async () => {
    // Logged on the 8x10, but the climb is a 12x12 climb: its hold ids are 12x12 holds.
    const eightByTen = await insertWoodsBoard(1);
    const tick = await insertTick({ climbUuid: climbs.woodsSized, boardType: 'woods', boardId: eightByTen });

    expect(inputsOf(await resolveOne(tick)).climb).toMatchObject({ boardName: 'woods', sizeId: 2 });
  });
});

describe('resolveTickImages, merged climbs', () => {
  it('refuses a tick whose climb was merged into a draft or a spray climb', async () => {
    const toDraft = await insertTick({ climbUuid: climbs.aliasToDraft, boardType: 'kilter' });
    const toSpray = await insertTick({ climbUuid: climbs.aliasToSpray, boardType: 'spray' });

    expect(await resolveTickImages(climberId, [toDraft, toSpray], 'board')).toEqual([
      { tickId: toDraft, unavailable: 'not_renderable' },
      { tickId: toSpray, unavailable: 'not_renderable' },
    ]);
  });

  it('refuses the same merges on the URL re-check', async () => {
    expect(await loadRenderableClimb(climbs.aliasToDraft)).toBeNull();
    expect(await loadRenderableClimb(climbs.aliasToDraft, { boardType: 'kilter' })).toBeNull();
    expect(await isClimbStillRenderable(climbs.aliasToSpray)).toBe(false);
    expect(await isClimbStillRenderable(climbs.aliasToSpray, { boardType: 'spray' })).toBe(false);
  });
});

describe('resolveTickImages, reads', () => {
  it("reads the climber's boards in its own transaction, never through the app pool", async () => {
    await insertWoodsBoard(2);
    const tick = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter' });
    const counted = countingDatabase();
    const appPoolSelect = vi.spyOn(db, 'select');

    const [resolution] = await resolveTickImages(climberId, [tick], 'board', { database: counted.database });

    expect(inputsOf(resolution).climb.boardName).toBe('kilter');
    expect(appPoolSelect).not.toHaveBeenCalled();
    // Ticks, climbs, follows and boards: all four inside the transaction.
    expect(counted.selects()).toBe(4);
  });

  it('reads a fixed number of times however many ids it is asked for', async () => {
    const oneTick = await insertTick({ climbUuid: climbs.kilter, boardType: 'kilter' });
    const manyTicks = [oneTick];
    for (let index = 1; index < MAX_TICK_IMAGE_IDS; index++) {
      const climbUuid = index % 2 === 0 ? climbs.kilter : climbs.tension;
      manyTicks.push(await insertTick({ climbUuid, boardType: climbUuid === climbs.kilter ? 'kilter' : 'tension' }));
    }

    const single = countingDatabase();
    await resolveTickImages(climberId, [oneTick], 'card', { database: single.database });
    const batch = countingDatabase();
    const resolutions = await resolveTickImages(climberId, manyTicks, 'card', { database: batch.database });

    expect(resolutions.every((resolution) => 'inputs' in resolution)).toBe(true);
    // Ticks, climbs, follows, boards and grades, once each.
    expect(single.selects()).toBe(5);
    expect(batch.selects()).toBe(single.selects());
  });
});
