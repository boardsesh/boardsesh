import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoRulesAcceptances as acceptances, users } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';

let world: ClimbVideoReviewWorld;
const climber = () => viewer(world.people.owner);
const needsRules = refusedWith('CLIMB_VIDEO_RULES');

const makeInput = () => ({ ...world.on, id: randomUUID(), angle: 40, isMirror: false, bytes: 4, muted: false });
const post = (input: ReturnType<typeof makeInput>, ctx: ConnectionContext = climber()) =>
  climbVideoMutations.postClimbVideo(null, { input }, ctx);
const remove = (id: string) => climbVideoMutations.deleteClimbVideo(null, { id }, climber());
const accept = (version = CLIMB_VIDEO_RULES_VERSION, ctx: ConnectionContext = climber()) =>
  climbVideoMutations.acceptClimbVideoRules(null, { version, displayedVersion: CLIMB_VIDEO_RULES_VERSION }, ctx);
const access = (ctx: ConnectionContext = climber()) => climbVideoQueries.climbVideoAccess(null, {}, ctx);
const accepted = () => db.select().from(acceptances).where(eq(acceptances.userId, world.people.owner));
const acceptedBefore = () =>
  db.insert(acceptances).values({ userId: world.people.owner, version: CLIMB_VIDEO_RULES_VERSION - 1 });

beforeEach(async () => {
  world = await climbVideoReviewWorld();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('posting a video', () => {
  it('waits for the rules, and then takes the very same request', async () => {
    const input = makeInput();
    await expect(access()).resolves.toMatchObject({
      canPost: true,
      rulesAccepted: false,
      rulesVersion: CLIMB_VIDEO_RULES_VERSION,
    });
    await expect(post(input)).rejects.toMatchObject(needsRules);
    expect(await world.row(input.id)).toBeUndefined();
    expect(world.worker.calls).toEqual([]);

    await expect(accept()).resolves.toBe(true);
    await expect(access()).resolves.toMatchObject({ canPost: true, rulesAccepted: true });
    await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING' });
    // It is one climber who agreed, not everybody.
    await expect(post(makeInput(), viewer(world.people.stranger))).rejects.toMatchObject(needsRules);
  });

  it.each(['notice', 'public'])('keeps version acceptance separate from publishing in %s mode', async (mode) => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', mode);
    const input = makeInput();
    const confirmed = { ...input, confirmPublicBeta: true };
    const needsConfirmation = refusedWith('PUBLIC_BETA_CONFIRMATION_REQUIRED');
    await acceptedBefore();
    await expect(post(input)).rejects.toMatchObject(needsConfirmation);
    await expect(post(confirmed)).rejects.toMatchObject(needsRules);

    // A current rules receipt still cannot stand in for confirming a video.
    await accept((await access()).rulesVersion);
    await expect(post(input)).rejects.toMatchObject(needsConfirmation);
    expect(await world.row(input.id)).toBeUndefined();
    expect(world.worker.calls).toEqual([]);
    await expect(post(confirmed)).resolves.toMatchObject({ state: 'UPLOADING' });
  });

  it('asks again for newer rules, but not about a video that was posted under the older ones', async () => {
    const input = makeInput();
    await accept();
    await post(input);
    await db.delete(acceptances);
    await acceptedBefore();
    await expect(access()).resolves.toMatchObject({ canPost: true, rulesAccepted: false });
    await expect(post(makeInput())).rejects.toMatchObject(needsRules);
    await expect(post(input)).resolves.toMatchObject({ state: 'UPLOADING' });
    await accept();
    const next = { ...makeInput(), ...(await world.addClimb()) };
    await expect(post(next)).resolves.toMatchObject({ state: 'UPLOADING' });
    // What they agreed to before stays written down.
    expect(await accepted()).toHaveLength(2);
  });
});

describe('agreeing to the rules', () => {
  it('never records the newer text when a bundle only echoes the server version', async () => {
    const version = (await access()).rulesVersion;
    for (const args of [{ version }, { version, displayedVersion: version - 1 }]) {
      await expect(climbVideoMutations.acceptClimbVideoRules(null, args, climber())).rejects.toMatchObject(needsRules);
    }
    expect(await accepted()).toEqual([]);
  });

  it('counts once, for the version that is there now', async () => {
    for (const version of [CLIMB_VIDEO_RULES_VERSION + 1, CLIMB_VIDEO_RULES_VERSION - 1, -1]) {
      await expect(accept(version)).rejects.toMatchObject(needsRules);
    }
    expect(await accepted()).toEqual([]);
    await accept();
    const first = await accepted();
    expect(first).toEqual([
      { userId: world.people.owner, version: CLIMB_VIDEO_RULES_VERSION, acceptedAt: expect.any(Date) },
    ]);
    await expect(accept()).resolves.toBe(true);
    expect(await accepted()).toEqual(first);
  });

  it('needs an account, goes with it, and does not wait for the switches', async () => {
    await expect(accept(undefined, signedOut())).rejects.toThrow('Authentication');
    await expect(access(signedOut())).resolves.toMatchObject({ canPost: false, rulesAccepted: false });
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(accept()).resolves.toBe(true);
    await db.delete(users).where(eq(users.id, world.people.owner));
    expect(await accepted()).toEqual([]);
  });
});

describe('deleting a video that the server does not know', () => {
  it('leaves no mark at the Worker for somebody who could never post one', async () => {
    await expect(remove(randomUUID())).resolves.toBe(true);
    expect(world.worker.calls).toEqual([]);
  });

  it('is told to the Worker for anybody who ever agreed to rules', async () => {
    await acceptedBefore();
    const id = randomUUID();
    await expect(remove(id)).resolves.toBe(true);
    expect(world.worker.jobs.get(id)?.status).toBe('deleted');
  });
});
