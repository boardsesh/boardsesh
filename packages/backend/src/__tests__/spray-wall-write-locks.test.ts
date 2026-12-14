import { describe, expect, it } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SPRAY_WALL_WRITE_LOCK_NAMESPACE } from '@boardsesh/shared-schema';

/**
 * Every writer of spray wall state takes the wall lock, and takes it FIRST.
 *
 * Editing a draft's holds, publishing, discarding, deleting the wall and writing a
 * climb against it all race each other: each reads some piece of the wall's state
 * (is this version still a draft? which generation is published? does the wall have
 * a published version at all?) and then writes on the strength of that read. Without
 * `pg_advisory_xact_lock(wall_id)` held across both, a publish landing in the window
 * turns an edit into a silent mutation of a PUBLISHED generation — moving every
 * climb set on it — or lets an angle change through on a wall that has just been
 * published.
 *
 * This is a SOURCE-level test on purpose. The behaviour it protects is a race, so a
 * behavioural test would have to interleave two transactions and would be flaky
 * about it; and the failure mode is someone adding a twelfth writer, or reordering
 * an existing one so a read happens before the lock. Reading the file catches both,
 * deterministically, at the moment the code is written.
 *
 * If you are here because this test failed: you added or moved a write to one of the
 * spray-owned tables. Put `await lockWallForWrite(tx, <wallId>)` at the top of that
 * transaction, and re-read anything you decided on before it.
 */

const SPRAY_WALLS_SOURCE = readFileSync(
  fileURLToPath(new URL('../graphql/resolvers/board/spray-walls.ts', import.meta.url)),
  'utf8',
);
const SPRAY_AUTHORING_SOURCE = readFileSync(
  fileURLToPath(new URL('../graphql/resolvers/climbs/spray-authoring.ts', import.meta.url)),
  'utf8',
);
const SPRAY_LOCK_SOURCE = readFileSync(
  fileURLToPath(new URL('../services/spray-wall-lock.ts', import.meta.url)),
  'utf8',
);
const MUTATIONS_SOURCE = readFileSync(
  fileURLToPath(new URL('../graphql/resolvers/climbs/mutations.ts', import.meta.url)),
  'utf8',
);
const CLIMB_AUTHORING_SOURCE = readFileSync(
  fileURLToPath(new URL('../graphql/resolvers/climbs/climb-authoring.ts', import.meta.url)),
  'utf8',
);

/**
 * How `saveClimb` and `updateClimb` reach the wall lock.
 *
 * Both hand their spray checks to `assertClimbWallPlacements` (#8514), which runs
 * the archived refusal, the alive-holds check and the visibility re-read in that
 * order, each under the wall lock. The resolvers' half of the contract is this one
 * statement: called inside the write transaction, before the climb row is written
 * or locked, and the feed decision taken from what it returns.
 */
const CLIMB_WALL_CHECK_CALL = 'sprayMayAnnounce = await assertClimbWallPlacements(tx, authoring)';

/** `saveClimb` opens on `db`, `updateClimb` on the receipt-wrapped `database`. */
function transactionOpenAt(body: string): number {
  return body.search(/\b(?:db|database)\.transaction\(/);
}

/**
 * A stand-in for a drizzle select chain: every builder method returns the chain,
 * and awaiting it yields `rows`. The scripted executors below hand one out per
 * `select()`, so a test controls what each read returns, in order.
 */
function drizzleQueryResolvingTo(rows: unknown[]): Record<string, unknown> {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'innerJoin', 'leftJoin', 'where', 'limit', 'orderBy']) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
  return chain;
}

/**
 * The tables whose rows ARE the wall's mutable state.
 *
 * `boardHoles` / `boardPlacements` are in the list because a hold's catalogue pair
 * is written and deleted alongside its `spray_wall_holds` row — a writer that
 * allocated catalogue ids outside the lock could hand the same id to two drafts.
 */
const GUARDED_TABLES = [
  'sprayWallVersions',
  'sprayWallHolds',
  'boardHoles',
  'boardPlacements',
  'sprayWalls',
  // The feed retraction is part of the same decision: it runs in the writer's
  // transaction so a visibility flip and the rows it retracts land together.
  // Listed here since the purge moved from raw SQL to drizzle (SW-05c), so the
  // pattern below still sees it as a write.
  'feedItems',
];

const WRITE_PATTERN = new RegExp(String.raw`\.(insert|update|delete)\(dbSchema\.(${GUARDED_TABLES.join('|')})\)`);

/** Raw SQL that writes the same state without going through drizzle. */
const RAW_WRITE_PATTERN = /DELETE FROM feed_items|UPDATE board_climbs/;

/**
 * The body of a named function or resolver property, by brace matching from its
 * opening `{`. Crude on purpose — a real parser would be a dependency for one test,
 * and the shapes here are all `name: async (...) => {` or `async function name(...) {`.
 */
function functionBody(source: string, name: string): string {
  const declaration = new RegExp(
    String.raw`(?:^|\n)\s*(?:export\s+)?(?:async\s+function\s+${name}\b|${name}:\s*async)`,
  );
  const match = declaration.exec(source);
  if (!match) {
    throw new Error(`could not find ${name} — did it get renamed?`);
  }

  // Skip the PARAMETER list before looking for the body: these signatures
  // destructure (`{ input }: { input: unknown }`), so the first `{` after the name
  // is a parameter, not the body. Balance the parens first, then take the next `{`.
  let cursor = source.indexOf('(', match.index + match[0].length);
  if (cursor === -1) {
    throw new Error(`could not find the parameters of ${name}`);
  }
  let parens = 0;
  for (; cursor < source.length; cursor++) {
    if (source[cursor] === '(') {
      parens++;
    } else if (source[cursor] === ')') {
      parens--;
      if (parens === 0) {
        break;
      }
    }
  }
  const open = source.indexOf('{', cursor);
  if (open === -1) {
    throw new Error(`could not find the body of ${name}`);
  }

  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === '{') {
      depth++;
    } else if (source[index] === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(open, index + 1);
      }
    }
  }
  throw new Error(`unbalanced braces reading ${name}`);
}

/** Offset of the first guarded write in a body, or -1. */
function firstWriteOffset(body: string): number {
  const drizzle = body.search(WRITE_PATTERN);
  const raw = body.search(RAW_WRITE_PATTERN);
  if (drizzle === -1) {
    return raw;
  }
  if (raw === -1) {
    return drizzle;
  }
  return Math.min(drizzle, raw);
}

/**
 * Every writer, named explicitly rather than discovered.
 *
 * A discovered list would quietly shrink if a function were renamed — the test would
 * keep passing while covering less. Naming them means a rename fails loudly, and the
 * list doubles as the answer to "what can change a wall?".
 */
const WRITERS: Array<{ name: string; source: string; why: string; exempt?: string }> = [
  {
    name: 'createSprayWall',
    source: SPRAY_WALLS_SOURCE,
    why: 'it inserts the spray_walls row itself',
    // The one writer that legitimately holds no lock: it CREATES the wall, so
    // there is no wall id to lock on until the insert has happened, and nothing
    // else can be touching a wall that does not exist yet. The id comes from a
    // sequence, so two concurrent creates cannot collide either.
    exempt: 'the wall does not exist yet, so there is nothing to lock on',
  },
  {
    name: 'insertSprayWallRows',
    source: SPRAY_WALLS_SOURCE,
    why: 'it inserts the spray_walls row for createSprayWall and resetSprayWall',
    // Same reason as createSprayWall, whose transaction body this is: the wall it
    // writes does not exist until the insert. resetSprayWall holds the SOURCE
    // wall's lock around it, which is a different wall.
    exempt: 'the wall it creates does not exist yet, so there is nothing to lock on',
  },
  {
    name: 'resetSprayWall',
    source: SPRAY_WALLS_SOURCE,
    why: 'the source wall must not be archived, deleted or cloned twice while the clone is made',
  },
  {
    name: 'archiveResetSourceUnderLock',
    source: SPRAY_WALLS_SOURCE,
    why: 'it stamps archived_at on the wall a reset clone replaces',
  },
  { name: 'createSprayWallVersion', source: SPRAY_WALLS_SOURCE, why: 'the one-draft check decides on a read' },
  { name: 'upsertSprayWallHolds', source: SPRAY_WALLS_SOURCE, why: 'the draft-status and alive-set reads decide' },
  { name: 'removeSprayWallHolds', source: SPRAY_WALLS_SOURCE, why: 'the draft-status and alive-set reads decide' },
  { name: 'publishSprayWallVersion', source: SPRAY_WALLS_SOURCE, why: 'supersede keys on current_version_id' },
  {
    name: 'publishDraftUnderLock',
    source: SPRAY_WALLS_SOURCE,
    why: 'it IS the publish: supersede, hold count, catalogue image and the integrity recompute',
  },
  {
    name: 'commitSprayWallVersion',
    source: SPRAY_WALLS_SOURCE,
    why: 'the draft-status and draft-purpose reads decide',
  },
  { name: 'discardSprayWallVersion', source: SPRAY_WALLS_SOURCE, why: 'the draft-status read decides' },
  { name: 'runUpdateSprayWall', source: SPRAY_WALLS_SOURCE, why: 'the angle rule reads current_version_id' },
  {
    name: 'setSprayWallRenderSettings',
    source: SPRAY_WALLS_SOURCE,
    why: 'it writes spray_walls.render_settings',
    // A single-column write to a column no hold, version or publish path reads
    // or writes. Its reads are a version's pins and frame (a generated
    // background is refused when the photo fails the quality gate), which never
    // change once written, and the stored background an older client's write
    // keeps — the same column, where the last call wins. A publish racing it
    // queues its own art. There is nothing to order it against.
    exempt: 'it decides only on immutable version geometry and its own column, which no other writer touches',
  },
  { name: 'deleteSprayWall', source: SPRAY_WALLS_SOURCE, why: 'a publish must not land on a wall being deleted' },
  {
    name: 'assertSprayHoldsAreAlive',
    source: SPRAY_AUTHORING_SOURCE,
    why: 'the saveClimb / updateClimb spray branch validates against the published generation',
  },
];

describe('every spray wall writer holds the wall lock', () => {
  it.each(WRITERS)('$name takes it, because $why', ({ name, source, exempt }) => {
    const body = functionBody(source, name);
    const lockAt = body.indexOf('lockWallForWrite(');

    if (exempt) {
      // Pinned as an exemption rather than simply omitted, so removing the reason
      // means removing the entry — and the coverage test below then fails.
      expect(lockAt, `${name} is listed exempt (${exempt}) but now locks — drop the exemption`).toBe(-1);
      return;
    }

    expect(lockAt, `${name} never calls lockWallForWrite`).toBeGreaterThanOrEqual(0);

    // …and INSIDE the transaction, not in front of it. `pg_advisory_xact_lock` is
    // transaction-scoped: called on the pool it takes a lock on a throwaway
    // connection, which commits and releases before the transaction that needed it
    // has even opened. That reads exactly like a correct writer — the call is
    // there, and it is before the first write — while serialising nothing. The
    // helpers are exempt: they take an executor and are called from inside their
    // caller's transaction, so `db.transaction(` never appears in their bodies.
    const transactionAt = body.indexOf('db.transaction(');
    if (transactionAt !== -1) {
      expect(
        lockAt,
        `${name} locks at ${lockAt}, outside the transaction that opens at ${transactionAt}`,
      ).toBeGreaterThan(transactionAt);
    }

    const writeAt = firstWriteOffset(body);
    if (writeAt === -1) {
      // Two shapes have no guarded write of their own and still have to lock.
      //
      // `assertSprayHoldsAreAlive` only READS — but it reads to authorize a write
      // its caller is about to make in the same transaction, so the lock still has
      // to be held from here on.
      //
      // `publishSprayWallVersion` and `commitSprayWallVersion` delegate every write
      // to `publishDraftUnderLock`, which is itself in this list and takes the lock
      // again (re-entrant within a transaction) before its first write. The
      // resolvers still lock, so a reader of either function sees the rule stated
      // where the transaction opens.
      //
      // `resetSprayWall` delegates its insert to `insertSprayWallRows` and holds
      // the SOURCE wall's lock so the source cannot change under the clone.
      expect([
        'assertSprayHoldsAreAlive',
        'publishSprayWallVersion',
        'commitSprayWallVersion',
        'resetSprayWall',
      ]).toContain(name);
      return;
    }
    expect(lockAt, `${name} writes at offset ${writeAt} before locking at ${lockAt}`).toBeLessThan(writeAt);
  });

  it('covers every writer in the file, so a new one cannot slip in unlisted', () => {
    // The named list above is the contract; this catches a TWELFTH writer being
    // added without being added to it.
    const resolverNames = [...SPRAY_WALLS_SOURCE.matchAll(/\n {2}(\w+): async \(/g)].map((match) => match[1]);
    const writersInFile = resolverNames.filter(
      (name) => firstWriteOffset(functionBody(SPRAY_WALLS_SOURCE, name)) !== -1,
    );
    const listed = new Set(WRITERS.map((writer) => writer.name));
    expect(writersInFile.filter((name) => !listed.has(name))).toEqual([]);
  });

  it('locks on the wall id, not the version id', () => {
    // A per-version lock would not make an edit and a publish queue: they contend on
    // different rows (a version row and the wall's `current_version_id`).
    const body = functionBody(SPRAY_LOCK_SOURCE, 'lockWallForWrite');
    expect(body).toMatch(/pg_advisory_xact_lock\(\$\{SPRAY_WALL_WRITE_LOCK_NAMESPACE\}, \$\{wallId\}\)/);
    expect(SPRAY_WALL_WRITE_LOCK_NAMESPACE).toBe(0x53505259);
  });
});

/**
 * The lock and the re-resolve, in that order, inside `assertSprayHoldsAreAlive`.
 *
 * The bug this pins: `SprayClimbTarget.publishedVersionNumber` is resolved BEFORE
 * the write transaction opens, so validating against it would mean validating
 * against a generation `publishSprayWallVersion` may have replaced since. The fix
 * is to take the lock and read the published generation again under it — and the
 * order matters, because a re-resolve before the lock is the same bug with more
 * steps.
 *
 * Asserted through a recording executor rather than a spy: the ORDER of the calls
 * the function actually makes to its database handle is the observable behaviour,
 * and a spy on a module-private helper would break the moment it is renamed.
 */
describe('assertSprayHoldsAreAlive re-resolves the published generation under the lock', () => {
  type Recorded = { kind: 'lock' | 'select'; detail: string };

  function recordingExecutor(publishedVersion: number, aliveHoldIds: number[]) {
    const calls: Recorded[] = [];
    let selectCount = 0;

    const executor = {
      execute: (query: unknown) => {
        // `lockWallForWrite` is the only `execute` on this path.
        calls.push({ kind: 'lock', detail: JSON.stringify(query).includes('advisory') ? 'advisory' : 'other' });
        return Promise.resolve([]);
      },
      select: () => {
        selectCount += 1;
        if (selectCount === 1) {
          calls.push({ kind: 'select', detail: 'publishedVersion' });
          return drizzleQueryResolvingTo([{ versionNumber: publishedVersion }]);
        }
        calls.push({ kind: 'select', detail: 'aliveHolds' });
        return drizzleQueryResolvingTo(aliveHoldIds.map((holdId) => ({ holdId })));
      },
    };

    return { calls, executor: executor as never };
  }

  it('locks first, then reads the published version, then the alive holds', async () => {
    const { calls, executor } = recordingExecutor(7, [11, 12]);
    const { assertSprayHoldsAreAlive } = await import('../graphql/resolvers/climbs/spray-authoring');

    await assertSprayHoldsAreAlive(executor, { wallId: 42, publishedVersionNumber: 1 }, [11]);

    expect(calls.map((call) => call.detail)).toEqual(['advisory', 'publishedVersion', 'aliveHolds']);
  });

  it('validates against the RE-RESOLVED generation, not the one on the target', async () => {
    // The target says version 1; the wall now says 7, and hold 11 is not alive at 7.
    // A function that trusted the target would accept the climb.
    const { executor } = recordingExecutor(7, [99]);
    const { assertSprayHoldsAreAlive } = await import('../graphql/resolvers/climbs/spray-authoring');

    await expect(assertSprayHoldsAreAlive(executor, { wallId: 42, publishedVersionNumber: 1 }, [11])).rejects.toThrow(
      /Hold 11 is not on this wall/i,
    );
  });

  it('does not touch the database at all when there are no holds to check', async () => {
    // The early return is ahead of the lock, so a metadata-only edit of a non-spray
    // climb cannot end up queueing behind somebody's reset.
    const { calls, executor } = recordingExecutor(7, []);
    const { assertSprayHoldsAreAlive } = await import('../graphql/resolvers/climbs/spray-authoring');

    await assertSprayHoldsAreAlive(executor, { wallId: 42, publishedVersionNumber: 7 }, []);
    expect(calls).toEqual([]);
  });
});

/**
 * `publishDraftUnderLock` re-reads the wall scoped to a LIVE row, and treats an
 * absent one as an error.
 *
 * Source-level, like the lock-ordering tests above and for the same reason: the
 * behaviour it protects is a window, not a state. `loadEditableWall` runs before
 * the transaction opens, and `deleteSprayWall` takes the same wall lock — so a
 * delete cannot interleave INSIDE the lock, but one that committed between the
 * authz read and the lock is ordinary. Forcing that window in a behavioural test
 * means interleaving two transactions and would be flaky about hitting it; the
 * outer gate (a wall already deleted when the call arrives) is covered
 * behaviourally in spray-wall-retired-reset.test.ts.
 *
 * The `IS NULL` scope alone is not enough, which is why the throw is asserted too:
 * a missing row without the throw would read as "nothing published yet" and
 * publish straight into a wall nobody can reach.
 */
describe('publishDraftUnderLock refuses a wall that has been deleted', () => {
  it('scopes its wall re-read to deleted_at IS NULL and throws when the row is gone', () => {
    const body = functionBody(SPRAY_WALLS_SOURCE, 'publishDraftUnderLock');

    const readAt = body.indexOf('const [wallNow]');
    expect(readAt, 'publishDraftUnderLock no longer re-reads the wall').toBeGreaterThanOrEqual(0);

    const readStatement = body.slice(readAt, body.indexOf(';', readAt));
    expect(readStatement, 'the wall re-read is not scoped to a live row').toMatch(
      /isNull\(dbSchema\.sprayWalls\.deletedAt\)/,
    );

    // …and the absent row is an error, before either `currentVersionId` guard.
    const throwAt = body.search(/if \(!wallNow\)\s*\{\s*throw notFoundError\(\);\s*\}/);
    expect(throwAt, 'an absent wall row is not treated as an error').toBeGreaterThan(readAt);
    // The code, not the comment above it that names the same expression.
    expect(throwAt).toBeLessThan(body.indexOf('if (wallNow.currentVersionId != null)'));
  });
});

/**
 * The same race as the climb.created decision below, from the other side:
 * `updateSprayWall` deciding whether the wall is LOSING public status. Read before
 * the transaction, that value is false for a wall a concurrent update has just made
 * public, so the `feed_items` purge is skipped and the announcement made in that
 * window outlives the wall's privacy.
 */
describe('the feed retraction decision is re-read under the wall lock', () => {
  it('updateSprayWall reads is_public after the lock, not before', () => {
    const body = functionBody(SPRAY_WALLS_SOURCE, 'runUpdateSprayWall');

    const lockAt = body.indexOf('lockWallForWrite(');
    const decisionAt = body.indexOf('const losingPublic =');
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(decisionAt, 'updateSprayWall no longer computes losingPublic').toBeGreaterThanOrEqual(0);
    expect(decisionAt, 'losingPublic is decided before the wall lock is held').toBeGreaterThan(lockAt);

    // …and from a fresh read, never from the wall loaded for the authz check.
    expect(body.slice(decisionAt, decisionAt + 200)).not.toMatch(/board\.isPublic/);
    expect(body.slice(0, decisionAt)).toMatch(/\.select\(\{\s*isPublic:/);
  });
});

/**
 * The feed decision is made under the lock, not carried in from before it.
 *
 * `SprayClimbTarget.publishesFeedEvents` is resolved before the write transaction
 * and the event is emitted after it commits. A concurrent `updateSprayWall` going
 * private in that window runs its `feed_items` purge BEFORE the emit, so a decision
 * based on the stale value writes a fresh row the purge has already been past.
 *
 * Pinned at source as well as behaviourally, because the race is a window of a few
 * milliseconds: a DB-level interleave test would be flaky about hitting it, while
 * "the resolver reads this under the lock" is exactly the property that fixes it.
 */
describe('the climb.created decision is re-read under the wall lock', () => {
  it.each(['saveClimb', 'updateClimb'])('%s decides from the locked read', (resolver) => {
    const body = functionBody(MUTATIONS_SOURCE, resolver);

    const lockedReadAt = body.indexOf(CLIMB_WALL_CHECK_CALL);
    expect(lockedReadAt, `${resolver} never re-reads visibility under the lock`).toBeGreaterThanOrEqual(0);

    // And the emit must consult the variable that read fills, never the value
    // carried in on the target.
    const emitAt = body.indexOf("type: 'climb.created'");
    expect(emitAt).toBeGreaterThan(lockedReadAt);
    expect(
      body.slice(0, emitAt),
      `${resolver} still gates the event on the pre-transaction sprayTarget.publishesFeedEvents`,
    ).not.toMatch(/(?:mayAnnounce|transitioningToPublished)[^\n]*sprayTarget\.publishesFeedEvents/);
  });

  it('assertClimbWallPlacements answers with the visibility it read under the lock', () => {
    const body = functionBody(CLIMB_AUTHORING_SOURCE, 'assertClimbWallPlacements');
    expect(body, 'the resolvers take their feed decision from this return value').toMatch(
      /return sprayWallMayAnnounceUnderLock\(transaction, target\.wallId\);/,
    );
  });

  it('reads visibility only after taking the lock', async () => {
    const calls: string[] = [];

    const executor = {
      execute: () => {
        calls.push('lock');
        return Promise.resolve([]);
      },
      select: () => {
        calls.push('read');
        return drizzleQueryResolvingTo([{ isPublic: false }]);
      },
    } as never;

    const { sprayWallMayAnnounceUnderLock } = await import('../graphql/resolvers/climbs/spray-authoring');
    await expect(sprayWallMayAnnounceUnderLock(executor, 42)).resolves.toBe(false);
    expect(calls).toEqual(['lock', 'read']);
  });
});

/**
 * An archived wall is read-only, and the refusal is decided under the wall lock.
 *
 * The archive is stamped by the replacing wall's first publish, under the archived
 * wall's lock. A writer that checked `archived_at` before taking the lock could
 * read "live", lose the race to that publish, and then write onto an archived wall.
 * What an archived wall still ALLOWS is behavioural, in spray-wall-reset-clone.test.ts.
 */
describe('an archived wall refuses writes, decided under the wall lock', () => {
  it.each([
    'createSprayWallVersion',
    'upsertSprayWallHolds',
    'removeSprayWallHolds',
    'commitSprayWallVersion',
    'publishSprayWallVersion',
  ])('%s checks right after the lock, before any write', (name) => {
    const body = functionBody(SPRAY_WALLS_SOURCE, name);
    const lockAt = body.indexOf('lockWallForWrite(');
    const guardAt = body.indexOf('assertSprayWallNotArchivedUnderLock(');
    expect(guardAt, `${name} never refuses an archived wall`).toBeGreaterThan(lockAt);
    const writeAt = firstWriteOffset(body);
    if (writeAt !== -1) {
      expect(guardAt).toBeLessThan(writeAt);
    }
  });

  it.each([
    // The insert is the write: the climb row does not exist before it.
    { resolver: 'saveClimb', rowAccess: 'tx.insert(UNIFIED_TABLES.climbs)' },
    // The row lock, not the UPDATE: wall lock before row lock is the order every
    // writer takes them in (see `lockClimbForEdit`), and the UPDATE follows it.
    { resolver: 'updateClimb', rowAccess: 'lockClimbForEdit(' },
  ])('$resolver checks under the lock, before it touches the climb row', ({ resolver, rowAccess }) => {
    const body = functionBody(MUTATIONS_SOURCE, resolver);
    const transactionAt = transactionOpenAt(body);
    const guardAt = body.indexOf(CLIMB_WALL_CHECK_CALL);
    const rowAt = body.indexOf(rowAccess);
    expect(transactionAt, `${resolver} no longer opens a write transaction`).toBeGreaterThanOrEqual(0);
    expect(guardAt, `${resolver} never refuses an archived wall under the lock`).toBeGreaterThan(transactionAt);
    expect(rowAt, `${resolver} no longer reaches the climb row through ${rowAccess}`).toBeGreaterThanOrEqual(0);
    expect(guardAt, `${resolver} touches the climb row before the wall checks`).toBeLessThan(rowAt);
  });

  it('assertClimbWallPlacements refuses an archived wall before it checks the holds', () => {
    // First, so an archived wall is refused as archived rather than on its holds.
    const body = functionBody(CLIMB_AUTHORING_SOURCE, 'assertClimbWallPlacements');
    const archivedAt = body.indexOf('assertSprayWallAcceptsClimbsUnderLock(');
    const holdsAt = body.indexOf('assertSprayHoldsAreAlive(');
    const visibilityAt = body.indexOf('sprayWallMayAnnounceUnderLock(');
    expect(archivedAt, 'assertClimbWallPlacements never refuses an archived wall').toBeGreaterThanOrEqual(0);
    expect(holdsAt, 'the holds are checked before the archived refusal').toBeGreaterThan(archivedAt);
    expect(visibilityAt).toBeGreaterThan(holdsAt);
  });

  it('takes the clone lock before the source lock, and account deletion walks walls the same way', () => {
    // publishDraftUnderLock holds the clone (always the higher id) and then takes
    // the source. deleteAccountSprayWalls holds every lock it takes until commit,
    // so it has to walk highest id first or the two can deadlock.
    const publishBody = functionBody(SPRAY_WALLS_SOURCE, 'publishDraftUnderLock');
    const cloneLockAt = publishBody.indexOf('lockWallForWrite(tx, wall.id)');
    expect(cloneLockAt).toBeGreaterThanOrEqual(0);
    expect(cloneLockAt).toBeLessThan(publishBody.indexOf('narrowToResetSourceUnderLock('));
    expect(cloneLockAt).toBeLessThan(publishBody.indexOf('archiveResetSourceUnderLock('));
    const deleteAccountSource = readFileSync(
      fileURLToPath(new URL('../graphql/resolvers/users/delete-account-spray-walls.ts', import.meta.url)),
      'utf8',
    );
    expect(deleteAccountSource).toContain('.orderBy(desc(dbSchema.sprayWalls.id))');
  });

  it('a write across the reset family locks all of it, account first and highest id first', () => {
    // Two writers write OTHER walls' rows, to null `training_consent_at` on the
    // rest of a reset family: `runUpdateSprayWall` when the owner switches
    // consent off, and `deleteSprayWall` when the live wall goes. So they need
    // those walls' locks too, taken in the order the two paths above use. The
    // account lock comes first because `resetSprayWall` holds it while it
    // clones: taken before the walk, no clone joins the family between the walk
    // and the write.
    const familyLockBody = functionBody(SPRAY_WALLS_SOURCE, 'lockResetFamilyForWrite');
    const accountLockAt = familyLockBody.indexOf('lockSprayWallAccount(');
    const walkAt = familyLockBody.indexOf('resetFamilyWallIds(');
    const wallLockAt = familyLockBody.indexOf('lockWallForWrite(');
    expect(accountLockAt).toBeGreaterThanOrEqual(0);
    expect(walkAt).toBeGreaterThan(accountLockAt);
    expect(wallLockAt).toBeGreaterThan(walkAt);
    expect(familyLockBody).toContain('.sort((first, second) => second - first)');

    // …and before anything else in the transaction: ahead of the wall's own lock
    // (or the family would be locked out of order) and of the first write.
    for (const writer of ['runUpdateSprayWall', 'deleteSprayWall']) {
      const body = functionBody(SPRAY_WALLS_SOURCE, writer);
      const familyLockAt = body.indexOf('lockResetFamilyForWrite(');
      expect(familyLockAt, `${writer} never locks the reset family`).toBeGreaterThan(body.indexOf('db.transaction('));
      expect(familyLockAt, `${writer} takes its own wall lock first`).toBeLessThan(body.indexOf('lockWallForWrite('));
      expect(familyLockAt, `${writer} writes before locking the family`).toBeLessThan(firstWriteOffset(body));
      expect(familyLockAt).toBeLessThan(body.indexOf('clearTrainingConsent('));
    }
  });

  it('resetSprayWall takes the account lock before the source wall lock, and both before it clones', () => {
    // The other half of "no clone joins the family unseen". A reset holds the
    // account lock from before it reads the source until it commits, so a family
    // write that takes the same lock first either sees the finished clone or
    // runs before the reset reads the consent it copies. Wall lock first would
    // also invert the account-then-walls order every other path uses.
    const body = functionBody(SPRAY_WALLS_SOURCE, 'resetSprayWall');
    const transactionAt = body.indexOf('db.transaction(');
    const accountLockAt = body.indexOf('lockSprayWallAccount(');
    const wallLockAt = body.indexOf('lockWallForWrite(');
    expect(transactionAt).toBeGreaterThanOrEqual(0);
    expect(accountLockAt, 'resetSprayWall never takes the account lock').toBeGreaterThan(transactionAt);
    expect(wallLockAt, 'the source wall is locked before the account').toBeGreaterThan(accountLockAt);
    // The consent the clone copies is read from the source AFTER both locks.
    expect(body.indexOf('source.wall.trainingConsentAt')).toBeGreaterThan(wallLockAt);
    expect(body.indexOf('insertSprayWallRows(')).toBeGreaterThan(wallLockAt);
  });

  it('a clone publishing with consent off clears the family under the source lock, with no new lock', () => {
    // `archiveResetSourceUnderLock` runs with the clone's lock held and takes
    // the source's. It must not take the account lock (walls are already held,
    // and every other path takes the account first) or the family's other wall
    // locks; its docstring says why it does not need them.
    const body = functionBody(SPRAY_WALLS_SOURCE, 'archiveResetSourceUnderLock');
    const sourceLockAt = body.indexOf('lockWallForWrite(tx, sourceWallId)');
    expect(sourceLockAt).toBeGreaterThanOrEqual(0);
    expect(body.indexOf('clearTrainingConsent(')).toBeGreaterThan(sourceLockAt);
    expect(body).not.toContain('lockSprayWallAccount(');
    expect(body).not.toContain('lockResetFamilyForWrite(');
  });
});

/**
 * The same contract, behaviourally: the calls `assertClimbWallPlacements` makes to
 * its transaction, in order. Through a scripted executor for the reason the
 * `assertSprayHoldsAreAlive` tests above give: the order is the behaviour.
 */
describe('assertClimbWallPlacements runs every spray check under the wall lock', () => {
  function scriptedExecutor(readResults: unknown[][]) {
    const calls: Array<'lock' | 'read'> = [];
    let reads = 0;

    const executor = {
      execute: (query: unknown) => {
        // `lockWallForWrite` is the only `execute` on this path.
        expect(JSON.stringify(query)).toContain('pg_advisory_xact_lock');
        calls.push('lock');
        return Promise.resolve([]);
      },
      select: () => {
        const rows = readResults[reads] ?? [];
        reads += 1;
        calls.push('read');
        return drizzleQueryResolvingTo(rows);
      },
    };

    return { calls, executor: executor as never };
  }

  // The target says the wall announces; the reads under the lock get the last word.
  const sprayPlan = {
    sprayTarget: { wallId: 42, publishedVersionNumber: 7, publishesFeedEvents: true },
    holds: [{ holdId: 11, frameNumber: 0, holdState: 'STARTING' }],
  } as never;

  it('locks before the archived read, then checks the holds, then re-reads visibility', async () => {
    const { calls, executor } = scriptedExecutor([
      [{ archivedAt: null }],
      [{ versionNumber: 7 }],
      [{ holdId: 11 }],
      [{ isPublic: true, hiddenAt: null }],
    ]);
    const { assertClimbWallPlacements } = await import('../graphql/resolvers/climbs/climb-authoring');

    await expect(assertClimbWallPlacements(executor, sprayPlan)).resolves.toBe(true);
    expect(calls).toEqual(['lock', 'read', 'lock', 'read', 'read', 'lock', 'read']);
  });

  it('refuses an archived wall before it reads a single hold', async () => {
    const { calls, executor } = scriptedExecutor([[{ archivedAt: new Date('2026-12-01T00:00:00Z') }]]);
    const { assertClimbWallPlacements } = await import('../graphql/resolvers/climbs/climb-authoring');
    const { SPRAY_WALL_CODES } = await import('../graphql/resolvers/board/spray-walls');

    await expect(assertClimbWallPlacements(executor, sprayPlan)).rejects.toMatchObject({
      extensions: { code: SPRAY_WALL_CODES.archived },
    });
    expect(calls).toEqual(['lock', 'read']);
  });

  it('answers from the locked read when the wall went private since the target was resolved', async () => {
    const { executor } = scriptedExecutor([
      [{ archivedAt: null }],
      [{ versionNumber: 7 }],
      [{ holdId: 11 }],
      [{ isPublic: false, hiddenAt: null }],
    ]);
    const { assertClimbWallPlacements } = await import('../graphql/resolvers/climbs/climb-authoring');

    await expect(assertClimbWallPlacements(executor, sprayPlan)).resolves.toBe(false);
  });

  it('leaves non-spray climbs alone: no wall lock, no reads', async () => {
    const { calls, executor } = scriptedExecutor([]);
    const { assertClimbWallPlacements } = await import('../graphql/resolvers/climbs/climb-authoring');

    await expect(assertClimbWallPlacements(executor, { sprayTarget: null, holds: [] } as never)).resolves.toBe(false);
    expect(calls).toEqual([]);
  });
});
