/**
 * Two climbers, one of whom can block the other, and two readers in no block:
 * a third climber and nobody at all. Shared by the `user-blocks-*` tests.
 *
 * `expectHiddenBetween` runs one surface for all of them, before and after the
 * block. It asks through the executable schema for every field a client could
 * select, and searches the whole answer, so a leak in a field no test names
 * still fails.
 */
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import type { GraphQLOutputType } from 'graphql';
import { eq, or } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { schema as executableSchema } from '../../graphql/index';

// `graphql` resolves to two module instances under the test transform; the
// schema was built with the CJS copy, so `execute` comes from the same one.
const { execute, getNamedType, isAbstractType, isLeafType, isObjectType, isRequiredArgument, parse } = createRequire(
  import.meta.url,
)('graphql') as typeof GraphQLModule;

/** Anna does the blocking. Every id, name and text of hers holds her id, and so for Ben and Cara. */
export const ANNA = 'blk-anna';
export const BEN = 'blk-ben';
/** Reads what Anna and Ben publish, and is in no block. */
export const CARA = 'blk-cara';
export const CLIMBERS: readonly string[] = [ANNA, BEN, CARA];
export type Viewer = string | null;

export const nameOf = (userId: string) => `${userId} climber`;
export const other = (userId: string) => (userId === ANNA ? BEN : ANNA);
export const viewer = (userId: Viewer): ConnectionContext =>
  ({ connectionId: `blocks-${userId ?? 'signed-out'}`, isAuthenticated: !!userId, userId }) as ConnectionContext;

export async function seedClimbers(): Promise<void> {
  await db
    .insert(schema.users)
    .values(
      CLIMBERS.map((id) => ({ id, email: `${id}@test.com`, name: nameOf(id), createdAt: new Date('2026-01-01') })),
    );
  await db.insert(schema.userProfiles).values(
    CLIMBERS.map((userId) => ({
      userId,
      displayName: nameOf(userId),
      avatarUrl: `https://img.example.test/${userId}.png`,
    })),
  );
}

/** One row, straight into the table: a read test must not pass because blocking removed a follow. */
export async function block(blockerId = ANNA, blockedId = BEN): Promise<void> {
  await db.insert(schema.userBlocks).values({ blockerId, blockedId }).onConflictDoNothing();
}

export async function clearBlocks(): Promise<void> {
  await db
    .delete(schema.userBlocks)
    .where(or(...CLIMBERS.flatMap((id) => [eq(schema.userBlocks.blockerId, id), eq(schema.userBlocks.blockedId, id)])));
}

export async function follow(followerId: string, followingId: string): Promise<void> {
  await db.insert(schema.userFollows).values({ followerId, followingId }).onConflictDoNothing();
}

/** Every field of a type that needs no argument, `depth` types deep. */
function selectionOf(outputType: GraphQLOutputType, depth: number, omit: ReadonlySet<string>): string {
  const type = getNamedType(outputType);
  if (isLeafType(type)) {
    return '';
  }
  if (isAbstractType(type)) {
    const members = executableSchema.getPossibleTypes(type).map((member) => {
      const fields = selectionOf(member, depth, omit);
      return fields && `... on ${member.name} ${fields}`;
    });
    return `{ __typename ${members.join(' ')} }`;
  }
  if (!isObjectType(type) || depth === 0) {
    return '';
  }
  const fields = Object.values(type.getFields()).flatMap((field) => {
    if (omit.has(field.name) || field.args.some(isRequiredArgument)) {
      return [];
    }
    if (isLeafType(getNamedType(field.type))) {
      return [field.name];
    }
    const nested = selectionOf(field.type, depth - 1, omit);
    return nested ? [`${field.name} ${nested}`] : [];
  });
  return fields.length > 0 ? `{ ${fields.join(' ')} }` : '';
}

export type Ask = { args?: string; depth?: number; omit?: readonly string[] };

/** Run one root field as `viewerId`, selecting everything it can answer. Errors stay in the result. */
export async function runField(
  operation: 'query' | 'mutation',
  field: string,
  viewerId: Viewer,
  { args = '', depth = 4, omit = [] }: Ask = {},
) {
  const root = operation === 'query' ? executableSchema.getQueryType() : executableSchema.getMutationType();
  const selection = selectionOf(root!.getFields()[field].type, depth, new Set(omit));
  const result = await execute({
    schema: executableSchema,
    document: parse(`${operation} { ${field}${args && `(${args})`} ${selection} }`),
    contextValue: viewer(viewerId),
  });
  return { answer: result.data?.[field] as unknown, errors: result.errors ?? [] };
}

/** `runField` for a query that must succeed. */
export async function ask(field: string, viewerId: Viewer, options: Ask = {}): Promise<unknown> {
  const { answer, errors } = await runField('query', field, viewerId, options);
  expect(errors.map((error) => `${field}: ${error.message}`)).toEqual([]);
  return answer;
}

/** Whether anything in an answer, id or text, is this climber's. */
export const mentions = (answer: unknown, userId: string) => (JSON.stringify(answer) ?? '').includes(userId);

type Surface = (viewerId: Viewer, subjectId: string) => Promise<unknown>;

/**
 * The issue's rule, for one surface. `surface` answers with whatever `viewerId`
 * gets where `subjectId` should show. Without a block all four readers find
 * them. With one, Anna and Ben lose each other and the other two lose nothing.
 */
export async function expectHiddenBetween(surface: Surface, options: { signedOut?: boolean } = {}): Promise<void> {
  const readers: Viewer[] = options.signedOut === false ? [CARA] : [CARA, null];
  const found = async (viewerId: Viewer, subjectId: string) => mentions(await surface(viewerId, subjectId), subjectId);
  const everyone = async () => ({
    annaFindsBen: await found(ANNA, BEN),
    benFindsAnna: await found(BEN, ANNA),
    others: await Promise.all(readers.flatMap((reader) => [ANNA, BEN].map((subject) => found(reader, subject)))),
  });
  const othersStillDo = readers.flatMap(() => [true, true]);

  await clearBlocks();
  expect(await everyone()).toEqual({ annaFindsBen: true, benFindsAnna: true, others: othersStillDo });
  await block();
  expect(await everyone()).toEqual({ annaFindsBen: false, benFindsAnna: false, others: othersStillDo });
}
