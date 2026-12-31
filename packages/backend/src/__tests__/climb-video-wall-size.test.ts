import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { acceptRules } from '../services/hosted-beta/rules';
import { PART_BYTES } from '../services/hosted-beta/worker';
import { blockUser } from '../services/user-blocks';
import { viewer } from './helpers/climb-video-world';
import { climbVideoBoardWorld, type ClimbVideoBoardWorld } from './helpers/climb-video-board-world';
import { refusedWith } from './helpers/climb-video-review-world';

const { boardClimbs, hostedBetaVideos: videos, userBoards } = schema;
/** Kilter Original, the layout of the climb. */
const SQUARE = 10;
const HOME = 8;
/** A size of the Kilter Homewall. */
const HOMEWALL = 25;
const SAY_ONE_PLACE = 'Give a board or a wall size, not both';
let world: ClimbVideoBoardWorld;
let climber: ConnectionContext;

beforeEach(async () => {
  world = await climbVideoBoardWorld();
  climber = viewer(world.people.owner);
  await acceptRules(world.people.owner, CLIMB_VIDEO_RULES_VERSION);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const input = (change: Partial<PostClimbVideoInput> = {}): PostClimbVideoInput => ({
  ...world.on,
  id: randomUUID(),
  angle: 40,
  isMirror: false,
  bytes: PART_BYTES + 1,
  muted: false,
  ...change,
});
const post = (video: PostClimbVideoInput) => climbVideoMutations.postClimbVideo(null, { input: video }, climber);
const set = (id: string, place: { boardUuid?: string | null; wallSizeId?: number | null }) =>
  climbVideoMutations.setClimbVideoBoard(null, { id, ...place }, climber);
const stored = async (id: string) =>
  (await db.select({ boardId: videos.boardId, sizeId: videos.sizeId }).from(videos).where(eq(videos.id, id)))[0];
const seenBy = (id: string, ctx: ConnectionContext) => climbVideoQueries.climbVideo(null, { id }, ctx);

/** Climbs and sizes that don't go together, by what is wrong. */
const unfit: Record<string, () => Promise<{ on: typeof world.on; wallSizeId: number }>> = {
  'of another layout': async () => ({ on: world.on, wallSizeId: HOMEWALL }),
  'nobody made': async () => ({ on: world.on, wallSizeId: 987654 }),
  'the climb is too big for': async () => ({
    on: await world.addClimb({ compatibleSizeIds: [SQUARE] }),
    wallSizeId: HOME,
  }),
  'of a layout that has only one': async () => ({
    on: await world.addClimb({ boardType: 'moonboard', layoutId: 2 }),
    wallSizeId: 1,
  }),
};

describe('posting a video with a wall size', () => {
  it.each([null, [], [SQUARE, HOME]])('saves one that fits a climb for sizes %j', async (compatibleSizeIds) => {
    const video = input({ ...(await world.addClimb({ compatibleSizeIds })), wallSizeId: HOME });
    await expect(post(video)).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(stored(video.id)).resolves.toEqual({ boardId: null, sizeId: HOME });
  });

  it.each(Object.keys(unfit))('takes the video without a size %s', async (kind) => {
    const { on, wallSizeId } = await unfit[kind]();
    const video = input({ ...on, wallSizeId });
    await expect(post(video)).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(stored(video.id)).resolves.toEqual({ boardId: null, sizeId: null });
  });

  it('refuses a size together with a board', async () => {
    const video = input({ boardUuid: (await world.addBoard()).uuid, wallSizeId: SQUARE });
    await expect(post(video)).rejects.toThrow(SAY_ONE_PLACE);
    await expect(stored(video.id)).resolves.toBeUndefined();
  });

  it('keeps the original wall size and requires public confirmation on a resumed upload', async () => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'public');
    const video = input({ wallSizeId: HOME, confirmPublicBeta: true });
    await post(video);
    await expect(post({ ...video, confirmPublicBeta: false })).rejects.toMatchObject({
      extensions: { code: 'PUBLIC_BETA_CONFIRMATION_REQUIRED' },
    });
    await expect(post({ ...video, wallSizeId: SQUARE })).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(stored(video.id)).resolves.toEqual({ boardId: null, sizeId: HOME });
  });

  it('resumes with another size, and keeps the first', async () => {
    const video = input({ wallSizeId: HOME });
    await post(video);
    for (const wallSizeId of [SQUARE, null, undefined]) {
      await expect(post({ ...video, wallSizeId })).resolves.toMatchObject({ state: 'UPLOADING' });
    }
    await expect(stored(video.id)).resolves.toMatchObject({ sizeId: HOME });
  });
});

describe('changing the wall size of a video', () => {
  it('swaps a board for a size, and a size for a board', async () => {
    const board = await world.addBoard();
    const id = await world.addVideo({ boardId: board.id });
    await expect(set(id, { wallSizeId: HOME })).resolves.toMatchObject({
      board: null,
      wallSize: { id: HOME, label: '8×12' },
    });
    await expect(stored(id)).resolves.toEqual({ boardId: null, sizeId: HOME });
    // As an app sends it that knows no sizes.
    await expect(set(id, { boardUuid: board.uuid })).resolves.toMatchObject({
      board: { uuid: board.uuid },
      wallSize: null,
    });
    await expect(stored(id)).resolves.toEqual({ boardId: board.id, sizeId: null });
  });

  it.each([{ boardUuid: null }, {}, { boardUuid: null, wallSizeId: null }])('takes it off with %j', async (nothing) => {
    const id = await world.addVideo({ sizeId: HOME });
    await expect(set(id, nothing)).resolves.toMatchObject({ board: null, wallSize: null });
    await expect(stored(id)).resolves.toEqual({ boardId: null, sizeId: null });
  });

  it('leaves no size behind a board that does not fit', async () => {
    const id = await world.addVideo({ sizeId: HOME });
    await set(id, { boardUuid: (await world.addBoard({ layoutId: 8 })).uuid });
    await expect(stored(id)).resolves.toEqual({ boardId: null, sizeId: null });
  });

  it.each(Object.keys(unfit))('refuses a size %s and changes nothing', async (kind) => {
    const { on, wallSizeId } = await unfit[kind]();
    const board = await world.addBoard();
    const id = await world.addVideo({ ...on, boardId: board.id });
    await expect(set(id, { wallSizeId })).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_SIZE'));
    await expect(stored(id)).resolves.toEqual({ boardId: board.id, sizeId: null });
  });

  it('refuses a size on a Spraywall, and one together with a board', async () => {
    await world.letOnWall([world.people.owner]);
    const [wall] = await db.select().from(userBoards).where(eq(userBoards.uuid, world.wall));
    const onWall = await world.addVideo(await world.addClimb(world.onWall));
    await expect(set(onWall, { wallSizeId: wall.sizeId })).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_SIZE'));
    const id = await world.addVideo({ sizeId: HOME });
    const both = { boardUuid: (await world.addBoard()).uuid, wallSizeId: SQUARE };
    await expect(set(id, both)).rejects.toThrow(SAY_ONE_PLACE);
    await expect(stored(id)).resolves.toMatchObject({ sizeId: HOME });
  });

  it('never has both, whoever writes the row', async () => {
    const board = await world.addBoard();
    await expect(world.addVideo({ boardId: board.id, sizeId: SQUARE })).rejects.toMatchObject({
      cause: { constraint_name: 'hosted_beta_videos_board_or_size_check' },
    });
  });
});

describe('who sees the wall size', () => {
  const home = { id: HOME, label: '8×12' };

  it('is everybody who may watch, in every list and in the queue of the admins', async () => {
    const id = await world.addVideo({ sizeId: HOME, reviewSince: new Date() });
    for (const ctx of [climber, world.stranger, world.nobody]) {
      await expect(seenBy(id, ctx)).resolves.toMatchObject({ board: null, namesLostBoard: false, wallSize: home });
      await expect(climbVideoQueries.climbVideos(null, world.on, ctx)).resolves.toMatchObject([{ wallSize: home }]);
    }
    await expect(world.inQueue(id)).resolves.toMatchObject({ video: { wallSize: home } });
  });

  it('is nobody who may not watch', async () => {
    const id = await world.addVideo({ sizeId: HOME });
    await blockUser(world.people.owner, world.people.stranger);
    await expect(seenBy(id, world.stranger)).resolves.toBeNull();
    const own = await world.addVideo({ ...(await world.addClimb()), sizeId: HOME, status: 'PROCESSING' });
    await expect(seenBy(own, world.nobody)).resolves.toBeNull();
  });

  it('is nobody for a video with a board that they may not know about', async () => {
    const hidden = await world.addBoard({ ownerId: world.people.owner, isPublic: false, gymId: null });
    const id = await world.addVideo({ boardId: hidden.id });
    const seen = await seenBy(id, world.stranger);
    expect(seen).toMatchObject({ board: null, namesLostBoard: false, wallSize: null });
    await db.update(userBoards).set({ deletedAt: new Date() }).where(eq(userBoards.id, hidden.id));
    await expect(seenBy(id, climber)).resolves.toMatchObject({ board: null, wallSize: null });
  });

  it('is there for a climb that no longer fits, and gone with a size that the catalogue lost', async () => {
    const id = await world.addVideo({ sizeId: HOME });
    await db
      .update(boardClimbs)
      .set({ compatibleSizeIds: [SQUARE] })
      .where(eq(boardClimbs.uuid, world.on.climbUuid));
    await expect(seenBy(id, climber)).resolves.toMatchObject({ wallSize: home });
    const unknown = await world.addVideo({ sizeId: 987654 });
    await expect(seenBy(unknown, climber)).resolves.toMatchObject({ wallSize: null });
  });
});
