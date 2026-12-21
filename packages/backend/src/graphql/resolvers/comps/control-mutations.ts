import { and, eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CompControlResult } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import { CompControlInputSchema } from '../../../validation/schemas';
import { applyRateLimit, validateInput } from '../shared/helpers';
import {
  assertCompOpenForSetup,
  bumpCategoryRevision,
  bumpCompRevision,
  compNotFound,
  compUuidOfCategory,
  requireCompCaller,
  requireCompHost,
  requireCompsEnabled,
} from './access';
import { CONTROL_MOVES, deriveCompStatus, type ControlMove } from './control-moves';
import { loadStaffSnapshot, notifyCompChanged } from './live-publish';

/**
 * The host's control moves (docs/product/gym-comps.md, "Running a category").
 * Each one names the category and the revision the console last saw. A stale
 * revision changes nothing and answers `conflict` with the state that won (the
 * `setSessionRestCadence` pattern); a move the category's status does not allow
 * is refused with CONFLICT. Every applied move moves the category's revision
 * and the comp's on by one, keeps the comp's status in step with its
 * categories, and publishes both live streams after the commit.
 */

/** Per caller and minute, shared by every control move. A comp needs a few a minute at most. */
export const COMP_CONTROL_RATE_LIMIT = 60;

type ControlArgs = { input: unknown };

/** Lock order, as every comp write: the comp row, then the category row. */
export async function lockCategoryForControl(
  tx: DbTransaction,
  categoryUuid: string,
  userId: string | null,
): Promise<{ comp: CompRow; category: CompCategoryRow }> {
  const compUuid = await compUuidOfCategory(tx, categoryUuid);
  if (!compUuid) {
    throw compNotFound();
  }
  let comp: CompRow | undefined;
  if (userId) {
    comp = await requireCompHost(compUuid, userId, tx, { lock: 'update' });
  } else {
    [comp] = await tx.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1).for('update');
  }
  if (!comp) {
    throw compNotFound();
  }
  assertCompOpenForSetup(comp);
  const [category] = await tx
    .select()
    .from(dbSchema.compCategories)
    .where(and(eq(dbSchema.compCategories.uuid, categoryUuid), eq(dbSchema.compCategories.compId, comp.id)))
    .limit(1)
    .for('update');
  if (!category) {
    throw compNotFound();
  }
  return { comp, category };
}

/** Make a move on locked rows, then move both revisions on and the comp's status with its categories. */
export async function applyControlMove(
  tx: DbTransaction,
  locked: { comp: CompRow; category: CompCategoryRow },
  move: ControlMove,
  userId: string | null,
): Promise<void> {
  await move({ tx, ...locked, userId, now: new Date() });
  await bumpCategoryRevision(tx, locked.category.id);
  const categories = await tx
    .select({ status: dbSchema.compCategories.status })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.compId, locked.comp.id));
  const status = deriveCompStatus(
    locked.comp.status,
    categories.map((category) => category.status),
  );
  await bumpCompRevision(tx, locked.comp.id, status === locked.comp.status ? {} : { status });
}

async function runControlMove(
  args: ControlArgs,
  ctx: ConnectionContext,
  move: ControlMove,
): Promise<CompControlResult> {
  await requireCompsEnabled();
  const userId = requireCompCaller(ctx);
  await applyRateLimit(ctx, COMP_CONTROL_RATE_LIMIT, 'compControl');
  const input = validateInput(CompControlInputSchema, args.input, 'input');
  const outcome = await db.transaction(async (tx) => {
    const locked = await lockCategoryForControl(tx, input.categoryUuid, userId);
    if (locked.category.revision !== input.expectedRevision) {
      return { applied: false, compId: locked.comp.id, revision: locked.category.revision };
    }
    await applyControlMove(tx, locked, move, userId);
    return { applied: true, compId: locked.comp.id, revision: locked.category.revision + 1 };
  });
  const snapshot = outcome.applied ? await notifyCompChanged(outcome.compId) : null;
  return {
    status: outcome.applied ? 'applied' : 'conflict',
    revision: outcome.revision,
    snapshot: snapshot ?? (await loadStaffSnapshot(outcome.compId)),
  };
}

function controlResolver(move: ControlMove) {
  return (_: unknown, args: ControlArgs, ctx: ConnectionContext) => runControlMove(args, ctx, move);
}

export const compControlMutations = Object.fromEntries(
  Object.entries(CONTROL_MOVES).map(([name, move]) => [name, controlResolver(move)]),
) as Record<keyof typeof CONTROL_MOVES, ReturnType<typeof controlResolver>>;
