import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import * as boardLock from '../services/board-reference-lock';
import { boardRepairStateHash } from '../services/board-repair-state';
import * as preview from '../services/board-queue-preview';
import * as sessionPrivacy from '../services/board-session-privacy';
import { acceptRules } from '../services/hosted-beta/rules';
import { PART_BYTES } from '../services/hosted-beta/worker';
import { mergeDuplicateBoards } from '../services/merge-duplicate-boards';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climbVideoBoardWorld, type ClimbVideoBoardWorld } from './helpers/climb-video-board-world';
import { refusedWith } from './helpers/climb-video-review-world';

const { hostedBetaVideos: videos, userBoards } = schema;
type Board = typeof userBoards.$inferSelect;
let world: ClimbVideoBoardWorld;
let on: { boardName: string; climbUuid: string };
let climber: ConnectionContext;

beforeEach(async () => {
  world = await climbVideoBoardWorld();
  on = world.on;
  climber = viewer(world.people.owner);
  await acceptRules(world.people.owner, CLIMB_VIDEO_RULES_VERSION);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const input = (change: Partial<PostClimbVideoInput> = {}): PostClimbVideoInput => ({
  ...on,
  id: randomUUID(),
  angle: 40,
  isMirror: false,
  bytes: PART_BYTES + 1,
  muted: false,
  ...change,
});
const post = (video: PostClimbVideoInput) => climbVideoMutations.postClimbVideo(null, { input: video }, climber);
const set = (id: string, boardUuid?: string | null, ctx = climber) =>
  climbVideoMutations.setClimbVideoBoard(null, { id, boardUuid }, ctx);
const storedBoard = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0]?.boardId;

async function merge(survivor: Board, duplicate: Board) {
  vi.spyOn(preview, 'publishBoardQueuePreviewTombstoneForBoard').mockResolvedValue(undefined);
  vi.spyOn(sessionPrivacy, 'notifyResourcePrivacyChanged').mockResolvedValue(undefined);
  const rows = await db
    .select()
    .from(userBoards)
    .where(inArray(userBoards.id, [survivor.id, duplicate.id]));
  await mergeDuplicateBoards(
    {
      gymUuid: world.gym.uuid,
      canonicalBoardUuid: survivor.uuid,
      duplicateBoardUuids: [duplicate.uuid],
      reason: 'Operator confirmed these are the same physical wall.',
      expectedStates: rows.map((row) => ({ boardUuid: row.uuid, stateHash: boardRepairStateHash(row, undefined) })),
    },
    world.admin,
  );
}

/** Boards that the climber can't have on this video, by what is wrong with them. */
const unfit: Record<string, () => Promise<string>> = {
  'of another type': async () => (await world.addBoard({ boardType: 'tension', name: 'Tension' })).uuid,
  'with another layout': async () => (await world.addBoard({ layoutId: 8 })).uuid,
  'they may not open': async () => (await world.addBoard({ isPublic: false })).uuid,
  'that was deleted': async () => (await world.addBoard({ deletedAt: new Date() })).uuid,
  'that never was': async () => randomUUID(),
  'nobody can read': async () => 'x'.repeat(5000),
};

describe('posting a video with a board', () => {
  it('saves the board', async () => {
    const board = await world.addBoard();
    const video = input({ boardUuid: board.uuid });
    await expect(post(video)).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(storedBoard(video.id)).resolves.toBe(board.id);
  });

  it.each(['the same', 'a different', 'no', 'an unknown'])('resumes with %s board', async (kind) => {
    const board = await world.addBoard();
    const video = input({ boardUuid: board.uuid });
    await post(video);
    const later: Record<string, string | null> = {
      'the same': board.uuid,
      'a different': (await world.addBoard()).uuid,
      no: null,
      'an unknown': randomUUID(),
    };
    await expect(post({ ...video, boardUuid: later[kind] })).resolves.toMatchObject({ state: 'UPLOADING' });
    // It stays with the first answer. Changing it is what setClimbVideoBoard is for.
    await expect(storedBoard(video.id)).resolves.toBe(board.id);
  });

  it('resumes an upload that an app without boards started', async () => {
    const video = input();
    await post(video);
    await expect(storedBoard(video.id)).resolves.toBeNull();
    await expect(post({ ...video, boardUuid: (await world.addBoard()).uuid })).resolves.toMatchObject({
      state: 'UPLOADING',
    });
  });

  it.each(Object.keys(unfit))('takes the video without a board %s', async (kind) => {
    const video = input({ boardUuid: await unfit[kind]() });
    await expect(post(video)).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(storedBoard(video.id)).resolves.toBeNull();
  });

  it('takes a private board of their own, and one they were let on', async () => {
    const own = await world.addBoard({ ownerId: world.people.owner, isPublic: false, gymId: null });
    const theirs = await world.addBoard({ isPublic: false });
    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: theirs.uuid, ownerId: theirs.ownerId, audience: 'invite_only' });
    await world.letOnBoard(theirs, world.people.owner);
    for (const board of [own, theirs]) {
      const video = input({ ...(await world.addClimb()), boardUuid: board.uuid });
      await post(video);
      await expect(storedBoard(video.id)).resolves.toBe(board.id);
    }
  });

  it('takes a board that was merged away for the one that stayed', async () => {
    const [survivor, duplicate] = [await world.addBoard(), await world.addBoard()];
    await merge(survivor, duplicate);
    const video = input({ boardUuid: duplicate.uuid });
    await post(video);
    await expect(storedBoard(video.id)).resolves.toBe(survivor.id);
  });

  it('takes the video without a board that goes away in the same moment', async () => {
    const board = await world.addBoard();
    const lock = boardLock.lockActiveBoardForWrite;
    vi.spyOn(boardLock, 'lockActiveBoardForWrite').mockImplementation(async (tx, identity) => {
      await db.update(userBoards).set({ deletedAt: new Date() }).where(eq(userBoards.id, board.id));
      return lock(tx, identity);
    });
    const video = input({ boardUuid: board.uuid });
    await expect(post(video)).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(storedBoard(video.id)).resolves.toBeNull();
  });
});

describe('changing the board of a video', () => {
  it('sets it on an old video, changes it and takes it off', async () => {
    const id = await world.addVideo();
    const [first, second] = [await world.addBoard({ name: 'First' }), await world.addBoard({ name: 'Second' })];
    await expect(set(id, first.uuid)).resolves.toMatchObject({ id, isMine: true, board: { name: 'First' } });
    await expect(set(id, second.uuid)).resolves.toMatchObject({ board: { name: 'Second' } });
    await expect(set(id, null)).resolves.toMatchObject({ id, board: null });
    await expect(storedBoard(id)).resolves.toBeNull();
  });

  it.each(Object.keys(unfit))('leaves out a board %s', async (kind) => {
    const id = await world.addVideo({ boardId: (await world.addBoard()).id });
    await expect(set(id, await unfit[kind]())).resolves.toMatchObject({ id, board: null });
  });

  it('is for the climber’s own posted videos', async () => {
    const board = await world.addBoard();
    const id = await world.addVideo();
    const pilot = await world.addVideo({ postedAt: null });
    const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
    await expect(set(id, board.uuid, viewer(world.people.stranger))).rejects.toMatchObject(unavailable);
    await expect(set(pilot, board.uuid)).rejects.toMatchObject(unavailable);
    await expect(set(randomUUID(), board.uuid)).rejects.toMatchObject(unavailable);
    await expect(set(id, board.uuid, signedOut() as ConnectionContext)).rejects.toThrow();
    await expect(storedBoard(id)).resolves.toBeNull();
    await expect(storedBoard(pilot)).resolves.toBeNull();
  });

  it('works while videos are switched off, without a link to the cover', async () => {
    const id = await world.addVideo();
    const { uuid } = await world.addBoard();
    await expect(set(id, uuid)).resolves.toMatchObject({ posterUrl: expect.any(String) });
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', '');
    await expect(set(id, uuid)).resolves.toMatchObject({ board: { uuid }, posterUrl: null });
  });
});

describe('a board that is merged away', () => {
  it('takes its videos along, so they show the one that stayed', async () => {
    const [survivor, duplicate] = [await world.addBoard({ name: 'Kept' }), await world.addBoard({ name: 'Double' })];
    const id = await world.addVideo({ boardId: duplicate.id });
    const other = await world.addVideo({ boardId: (await world.addBoard({ name: 'Elsewhere' })).id });
    const sized = await world.addVideo({ sizeId: 8 });
    await expect(world.boardSeenBy(id, world.stranger)).resolves.toMatchObject({ name: 'Double' });
    await merge(survivor, duplicate);
    await expect(world.boardSeenBy(id, world.stranger)).resolves.toMatchObject({ uuid: survivor.uuid, name: 'Kept' });
    await expect(world.boardSeenBy(other, world.stranger)).resolves.toMatchObject({ name: 'Elsewhere' });
    await expect(world.row(id)).resolves.toMatchObject({ boardId: survivor.id, sizeId: null });
    await expect(world.row(sized)).resolves.toMatchObject({ boardId: null, sizeId: 8 });
  });
});
