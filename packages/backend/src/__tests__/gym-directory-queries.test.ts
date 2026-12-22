import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { buildSchema, execute, isObjectType, Kind, parse, type GraphQLResolveInfo } from 'graphql';
import { getTableColumns } from 'drizzle-orm';
import { gyms } from '@boardsesh/db/schema';
import {
  SEARCH_GYMS_DIRECTORY,
  SEARCH_GYMS_DIRECTORY_COUNTS,
  type SearchGymsDirectoryQueryResponse,
} from '@boardsesh/graphql/operations';
import { typeDefs, type ConnectionContext, type SearchGymsInput } from '@boardsesh/shared-schema';
import { validateOperation } from '../graphql/query-validation';
import { socialGymQueries } from '../graphql/resolvers/social/gyms';
import { selectedDirectoryFields } from '../graphql/resolvers/social/gym-directory';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';

// Observe actual SQL submissions, not calls that build correlated subqueries.
const { submit } = vi.hoisted(() => ({
  submit: vi.fn<(statement: string, params: unknown[]) => Promise<{ rows: unknown[] }>>(),
}));
vi.mock('../db/client', async () => {
  const { drizzle } = await import('drizzle-orm/pg-proxy');
  return { db: drizzle(submit) };
});

const schema = buildSchema(typeDefs.join('\n'));
const directoryInput = { requireSlug: true, requireLocation: true, limit: 24, offset: 0 };
const proximity = { latitude: 48, longitude: 3, radiusKm: 25 };
const gymRows = Array.from({ length: 24 }, (_, index): Record<string, unknown> => ({
  // postgres-js returns BIGSERIAL as text. Only Drizzle projections convert it automatically.
  id: String(index + 1),
  uuid: `gym-${index + 1}`,
  name: `Gym ${index + 1}`,
  slug: `slug-${index + 1}`,
  owner_id: index === 0 ? SYSTEM_BOARD_OWNER_ID : 'owner',
  address: 'Main Street',
  latitude: 48,
  longitude: 3,
  created_at: '2026-01-01 00:00:00',
}));

async function search(document: string, input: SearchGymsInput, userId?: string) {
  const parsed = parse(document);
  expect(validateOperation(schema, parsed)).toEqual([]);
  const result = await execute({
    schema,
    document: parsed,
    variableValues: { input },
    rootValue: {
      searchGyms: (args: { input: SearchGymsInput }, context: ConnectionContext, info: GraphQLResolveInfo) =>
        socialGymQueries.searchGyms(null, args, context, info),
    },
    contextValue: { isAuthenticated: Boolean(userId), userId },
  });
  expect(result.errors).toBeUndefined();
  return result.data;
}

beforeEach(() => {
  submit.mockReset().mockImplementation(async (statement, params) => {
    if (statement.startsWith('SELECT count(*)')) {
      return { rows: [{ count: 40 }] };
    }
    if (statement.startsWith('select count(*) from "gyms"')) {
      return { rows: [[40]] };
    }
    if (statement.startsWith('SELECT *')) {
      return { rows: gymRows.slice(0, Number(params.at(-2))) };
    }
    if (statement.includes('from "gyms"') && statement.includes('limit')) {
      const columns = Object.values(getTableColumns(gyms));
      const limit = Number(params.at(statement.includes('offset') ? -2 : -1));
      return { rows: gymRows.slice(0, limit).map((gym) => columns.map(({ name }) => gym[name] ?? null)) };
    }
    if (statement.startsWith('select "gym_id", "board_type", "angle", count(*)')) {
      return {
        rows: [
          ...[10, 15, 20, 25, 30, 35, 40].map((angle) => [1, 'kilter', angle, 1]),
          [1, 'moonboard', 40, 2],
          [2, 'tension', 30, 1],
        ],
      };
    }
    if (statement.startsWith('select "id" from "gyms"')) {
      return { rows: [[2]] };
    }
    return { rows: [] };
  });
});

describe('public gym directory SQL', () => {
  it('counts the four facets with four filtered counts and no row reads', async () => {
    expect(await search(SEARCH_GYMS_DIRECTORY_COUNTS, {})).toEqual({
      all: { totalCount: 40 },
      kilter: { totalCount: 40 },
      moonboard: { totalCount: 40 },
      tension: { totalCount: 40 },
    });
    expect(submit).toHaveBeenCalledTimes(4);
    for (const [statement] of submit.mock.calls) {
      expect(statement).toContain('select count(*) from "gyms"');
      expect(statement).toContain('"is_public"');
      expect(statement).toContain('"is_listed"');
      expect(statement).toContain('"deleted_at" is null');
      expect(statement).toContain('"slug" IS NOT NULL');
      expect(statement).toContain('"latitude" BETWEEN -90 AND 90');
      expect(statement).toContain('"longitude" BETWEEN -180 AND 180');
    }
    const boardFilters = submit.mock.calls.map(([, params]) =>
      params.filter((param) => typeof param === 'string' && !['board', 'public'].includes(param)),
    );
    expect(boardFilters).toEqual([[], ['kilter'], ['moonboard'], ['tension']]);
  });

  it.each([{}, proximity])('batches 24 anonymous cards in four queries for %o', async (location) => {
    const result = await search(SEARCH_GYMS_DIRECTORY, { ...directoryInput, ...location });
    expect(submit).toHaveBeenCalledTimes(4);
    const page = result?.searchGyms as SearchGymsDirectoryQueryResponse['searchGyms'];
    expect(page.totalCount).toBe(40);
    const cards = page.gyms;
    expect(cards).toHaveLength(24);
    expect(cards[0]).toEqual({
      uuid: 'gym-1',
      name: 'Gym 1',
      slug: 'slug-1',
      address: 'Main Street',
      latitude: 48,
      longitude: 3,
      isClaimed: false,
      listingState: 'UNCLAIMED',
      logoUrl: null,
      boardSummaries: [
        ...[10, 15, 20, 25, 30, 35].map((angle) => ({ boardType: 'kilter', angle })),
        { boardType: 'moonboard', angle: 40 },
      ],
      // Every listed board, past the angle cap and both MoonBoards at 40°.
      boardCount: 9,
    });
    expect(cards[1]).toMatchObject({
      uuid: 'gym-2',
      isClaimed: true,
      listingState: 'RUN_BY_GYM',
      boardSummaries: [{ boardType: 'tension', angle: 30 }],
      boardCount: 1,
    });
    expect(cards[2]).toMatchObject({
      uuid: 'gym-3',
      isClaimed: true,
      listingState: 'CLIMBER_LISTED',
      boardSummaries: [],
      boardCount: 0,
    });
    const variants = submit.mock.calls.find(([statement]) => statement.includes('count(*) from "user_boards"'));
    expect(variants?.[0]).toContain(
      'group by "user_boards"."gym_id", "user_boards"."board_type", "user_boards"."angle"',
    );
    expect(variants?.[0]).toContain('"deleted_at" is null');
    expect(variants?.[0]).toContain(
      'order by "user_boards"."gym_id", "user_boards"."board_type", "user_boards"."angle"',
    );
    expect(variants?.[0]).toContain('"resource_privacy"');
    expect(variants?.[1].filter((param) => typeof param === 'number')).toHaveLength(24);
  });

  it('resolves aliased connection fields through fragments without fetching a proximity page', async () => {
    const document = `
      query Nearby($input: SearchGymsInput!) { searchGyms(input: $input) { ...Counts } }
      fragment Counts on GymConnection { count: totalCount more: hasMore }
    `;
    const result = await search(document, { ...directoryInput, ...proximity, offset: 24 });
    expect(result?.searchGyms).toEqual({ count: 40, more: false });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toContain('ST_DWithin');
  });

  it('skips staff and board lookups for a names-only anonymous query', async () => {
    const document = `
      query Names($input: SearchGymsInput!) { searchGyms(input: $input) { rows: gyms { label: name } } }
    `;
    const result = await search(document, { ...directoryInput, limit: 1 });
    expect(result?.searchGyms).toEqual({ rows: [{ label: 'Gym 1' }] });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('keeps full enrichment for a wider selection hidden in a named fragment', async () => {
    const document = `
      query Owners($input: SearchGymsInput!) { searchGyms(input: $input) { gyms { uuid ...Owner } } }
      fragment Owner on Gym { id: ownerId canEdit }
    `;
    const result = await search(document, { ...directoryInput, limit: 1 });
    expect(result?.searchGyms).toEqual({
      gyms: [{ uuid: 'gym-1', id: SYSTEM_BOARD_OWNER_ID, canEdit: false }],
    });
  });

  it.each([{}, proximity])('gives a signed-in directory search the anonymous cards for %o', async (location) => {
    const input = { ...directoryInput, ...location };
    const anonymous = await search(SEARCH_GYMS_DIRECTORY, input);
    const anonymousStatements = [...submit.mock.calls];
    submit.mockClear();

    expect(await search(SEARCH_GYMS_DIRECTORY, input, 'viewer')).toEqual(anonymous);
    // Same four batched statements: nothing per gym and no viewer reads (no
    // membership, follow, role or owner profile). The viewer id appears only
    // where a proximity search measures the lister's own home wall from its
    // exact point (gym-home-wall-pin.ts).
    expect(submit).toHaveBeenCalledTimes(anonymousStatements.length);
    expect(submit).toHaveBeenCalledTimes(4);
    for (const [statement, params] of submit.mock.calls) {
      expect(statement).not.toMatch(/"(gym_members|gym_follows|community_roles|comments|users)"/);
      if (params.includes('viewer')) {
        expect(statement).toMatch(/"gyms"\."owner_id" <> \$\d+/);
      }
    }
  });

  it('still enriches each gym when a signed-in client selects canClaim', async () => {
    const document = `
      query Claimable($input: SearchGymsInput!) { searchGyms(input: $input) { gyms { uuid canClaim } } }
    `;
    const result = await search(document, { ...directoryInput, limit: 1 }, 'viewer');
    expect(result?.searchGyms).toEqual({ gyms: [{ uuid: 'gym-1', canClaim: true }] });
    const readsViewerMembership = submit.mock.calls.some(
      ([statement, params]) => statement.includes('from "gym_members"') && params.includes('viewer'),
    );
    expect(readsViewerMembership).toBe(true);
  });
});

describe('directory field guard', () => {
  // Fields that depend on who asks, or expose the owner. Selecting any one must
  // send searchGyms down the per-gym enrichment, never the shared projection.
  const viewerFields = [
    'isFollowedByMe',
    'isMember',
    'myRole',
    'canEdit',
    'canGrantAccess',
    'canClaim',
    'canDelete',
    'deleteBlocker',
    'myPendingClaim',
    'ownerId',
    'ownerDisplayName',
    'ownerAvatarUrl',
  ];
  const directoryFields = 'uuid slug name address latitude longitude isClaimed listingState boardSummaries __typename';
  const selectionInfo = (gymFields: string) => {
    const [operation] = parse(`{ searchGyms(input: {}) { gyms { ${gymFields} } } }`).definitions;
    if (operation.kind !== Kind.OPERATION_DEFINITION) {
      throw new Error('Expected an operation');
    }
    return { fieldNodes: operation.selectionSet.selections, fragments: {} } as unknown as GraphQLResolveInfo;
  };

  it('names fields the Gym type still has', () => {
    const gymType = schema.getType('Gym');
    const gymFieldNames = isObjectType(gymType) ? Object.keys(gymType.getFields()) : [];
    expect(gymFieldNames).toEqual(expect.arrayContaining(viewerFields));
  });

  it('takes the batched projection for every directory field', () => {
    expect(selectedDirectoryFields(selectionInfo(directoryFields))).not.toBeNull();
  });

  it.each(viewerFields)('enriches each gym when %s is selected', (field) => {
    expect(selectedDirectoryFields(selectionInfo(`${directoryFields} ${field}`))).toBeNull();
  });
});
