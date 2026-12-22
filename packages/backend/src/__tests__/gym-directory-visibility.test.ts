import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type * as GraphQLModule from 'graphql';
import { expect, it, vi } from 'vite-plus/test';
import { gymClaims, gymMembers, gyms, resourcePrivacy, userBoards, users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema } from '../graphql/index';
import { privacyMutations } from '../graphql/resolvers/privacy';
import type { ConnectionContext } from '@boardsesh/shared-schema';

const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

async function makeGym() {
  const ownerId = randomUUID();
  await db.insert(users).values({ id: ownerId, email: ownerId + '@example.com', name: 'Gym owner' });
  const uuid = randomUUID();
  const [gym] = await db
    .insert(gyms)
    .values({
      uuid,
      ownerId,
      name: uuid,
      slug: uuid,
      isPublic: true,
      isListed: true,
      latitude: 51,
      longitude: -1,
    })
    .returning();
  const addBoard = async (
    boardType: string,
    angle: number,
    isPublic = true,
    isUnlisted = false,
    boardOwner = ownerId,
  ) => {
    const boardUuid = randomUUID();
    await db.insert(userBoards).values({
      uuid: boardUuid,
      slug: boardUuid,
      name: boardType,
      ownerId: boardOwner,
      gymId: gym.id,
      boardType,
      angle,
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
      isPublic,
      isUnlisted,
    });
    return boardUuid;
  };
  const search = async (input: Record<string, unknown>, fields = '', viewerId?: string) => {
    const result = await graphql({
      schema,
      source: `query Directory($input: SearchGymsInput!) {
        searchGyms(input: $input) { totalCount gyms { uuid boardSummaries { boardType angle } ${fields} } }
      }`,
      contextValue: { connectionId: randomUUID(), isAuthenticated: !!viewerId, userId: viewerId },
      variableValues: { input: { query: uuid, ...input } },
    });
    expect(result.errors).toBeUndefined();
    return result.data?.searchGyms;
  };
  return { uuid, gymId: gym.id, ownerId, addBoard, search };
}

it('only counts publicly listed boards, including when selecting full gym fields', async () => {
  const { uuid, ownerId, addBoard, search } = await makeGym();
  await addBoard('kilter', 40);
  await addBoard('kilter', 40);
  await addBoard('kilter', 15, false);
  await addBoard('moonboard', 25, true, true);
  await addBoard('spray', 35);
  const resourceId = await addBoard('tension', 30);
  await db.insert(resourcePrivacy).values({ kind: 'board', resourceId, ownerId, audience: 'only_me' });

  const card = { uuid, boardSummaries: [{ boardType: 'kilter', angle: 40 }] };
  expect(await search({})).toEqual({ totalCount: 1, gyms: [card] });
  const full = { ...card, boardCount: 2, boardTypes: ['kilter'] };
  expect(await search({}, 'boardCount boardTypes')).toEqual({ totalCount: 1, gyms: [full] });
  expect(await search({}, 'boardCount boardTypes canEdit', ownerId)).toEqual({
    totalCount: 1,
    gyms: [{ ...full, canEdit: true }],
  });
});

it.each([false, true])(
  'matches the editor roster and collapses duplicate angles (public twin %s)',
  async (publicTwin) => {
    const { uuid, ownerId, addBoard, search } = await makeGym();
    const other = await makeGym();
    const mine = await addBoard('kilter', 40, false);
    const twin = publicTwin ? await addBoard('kilter', 40) : undefined;
    await addBoard('tension', 25, false, false, other.ownerId);
    const detail = await graphql({
      schema,
      source: `query Gym($uuid: ID!) {
      gym(gymUuid: $uuid) { boardCount boardTypes boardSummaries { boardType angle } }
      gymBoards(gymUuid: $uuid) { uuid }
    }`,
      contextValue: { connectionId: randomUUID(), isAuthenticated: true, userId: ownerId },
      variableValues: { uuid },
    });
    expect(detail.errors).toBeUndefined();
    const expected = twin ? [{ uuid: mine }, { uuid: twin }] : [{ uuid: mine }];
    const summary = { boardTypes: ['kilter'], boardSummaries: [{ boardType: 'kilter', angle: 40 }] };
    expect(detail.data?.gymBoards).toHaveLength(expected.length);
    expect(detail.data?.gymBoards).toEqual(expect.arrayContaining(expected));
    expect(detail.data?.gym).toEqual({ boardCount: expected.length, ...summary });
    expect(await search({}, 'boardCount boardTypes', ownerId)).toEqual({
      totalCount: 1,
      gyms: [twin ? { uuid, boardCount: 1, ...summary } : { uuid, boardCount: 0, boardTypes: [], boardSummaries: [] }],
    });
  },
);

it.each(['CLIMBER_LISTED', 'RUN_BY_GYM'] as const)(
  'gives signed-in viewers, gym staff included, the anonymous %s directory card',
  async (listingState) => {
    const { uuid, gymId, ownerId, addBoard, search } = await makeGym();
    const editorId = randomUUID();
    await db.insert(users).values({ id: editorId, email: editorId + '@example.com', name: 'Gym editor' });
    await db.insert(gymMembers).values({ gymId, userId: editorId, role: 'editor' });
    if (listingState === 'RUN_BY_GYM') {
      await db.insert(gymClaims).values({ gymId, claimantUserId: ownerId, method: 'admin', status: 'approved' });
    }
    await addBoard('kilter', 40);
    await addBoard('kilter', 15, false);
    await addBoard('moonboard', 25, true, true);
    await addBoard('tension', 20, false, false, editorId);
    const resourceId = await addBoard('tension', 30);
    await db.insert(resourcePrivacy).values({ kind: 'board', resourceId, ownerId, audience: 'only_me' });

    // Every DIRECTORY_FIELDS entry: these selections take the batched projection.
    const directoryFields = 'slug name address latitude longitude isClaimed listingState __typename';
    type DirectoryPage = { totalCount: number; gyms: Record<string, unknown>[] };
    const anonymous = (await search({}, directoryFields)) as DirectoryPage;
    expect(anonymous.gyms).toEqual([
      expect.objectContaining({
        uuid,
        isClaimed: true,
        listingState,
        boardSummaries: [{ boardType: 'kilter', angle: 40 }],
      }),
    ]);

    for (const viewerId of [ownerId, editorId, randomUUID()]) {
      expect(await search({}, directoryFields, viewerId)).toEqual(anonymous);
      // canEdit forces the per-gym enrichment; its directory fields must agree.
      expect(await search({}, `${directoryFields} canEdit`, viewerId)).toEqual({
        totalCount: 1,
        gyms: [{ ...anonymous.gyms[0], canEdit: viewerId === ownerId || viewerId === editorId }],
      });
    }
  },
);

it('keeps private boards out of filter matches and totals', async () => {
  const { ownerId, addBoard, search } = await makeGym();
  await addBoard('kilter', 40);
  await addBoard('kilter', 15, false);
  await addBoard('moonboard', 25, true, true);
  const resourceId = await addBoard('tension', 30);
  await db.insert(resourcePrivacy).values({ kind: 'board', resourceId, ownerId, audience: 'only_me' });
  expect(await search({ boardTypes: ['kilter'], angles: [40] })).toMatchObject({ totalCount: 1 });
  for (const filter of [
    { boardTypes: ['moonboard'] },
    { boardTypes: ['tension'] },
    { angles: [15] },
    { multiBoardTypeOnly: true },
  ]) {
    expect(await search(filter)).toEqual({ totalCount: 0, gyms: [] });
  }
});

it('refreshes gym cards after changing a linked board audience through privacy settings', async () => {
  const { ownerId, addBoard, search } = await makeGym();
  const resourceId = await addBoard('kilter', 40);
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  vi.stubEnv('REVALIDATE_SECRET', 'fixture');
  vi.stubEnv('BOARDSESH_WEB_URL', 'https://www.example.org');
  const request = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  try {
    await privacyMutations.updateResourcePrivacy(null, { input: { kind: 'board', resourceId, audience: 'only_me' } }, {
      connectionId: randomUUID(),
      isAuthenticated: true,
      userId: ownerId,
    } as ConnectionContext);
    expect(request).toHaveBeenCalledWith(
      'https://www.example.org/api/internal/revalidate-marketing',
      expect.objectContaining({ body: '{"group":"gyms"}' }),
    );
    expect(await search({ boardTypes: ['kilter'] })).toEqual({ totalCount: 0, gyms: [] });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
