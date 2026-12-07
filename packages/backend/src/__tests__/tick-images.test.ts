import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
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
  canonical: string;
  mergedAway: string;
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
    canonical: randomUUID(),
    mergedAway: randomUUID(),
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
    { uuid: climbs.canonical, ...kilter, name: 'Canonical climb' },
  ]);
  await db.insert(schema.boardClimbAliases).values({
    boardType: 'kilter',
    aliasUuid: climbs.mergedAway,
    canonicalUuid: climbs.canonical,
    source: 'test',
  });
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
