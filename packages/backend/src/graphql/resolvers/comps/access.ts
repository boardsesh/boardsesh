import { and, eq, sql, type AnyColumn } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import { isGymCompsEnabled } from '../../../services/gym-comps-flag';
import { requireAuthenticated } from '../shared/helpers';
import { resolveCanonicalGym, userCanEditGym } from '../social/gyms';

/**
 * Who may do what with a comp (docs/product/gym-comps.md, "Roles"):
 *
 * - **Host**: the gym's owner, admins and editors (the `requireGymEditAccess`
 *   rule, read on the comp's gym), or a `comp_staff` row with role `host`.
 *   Hosts change setup and, in later slices, run the comp.
 * - **Judge**: a `comp_staff` row with role `judge`. Judges read setup, check
 *   climbers in and mark no-shows, and, in later slices, score. They change no
 *   other setup.
 * - Everyone else reads the public shape only, and none of this.
 *
 * Every write reads the role again inside its own transaction, after locking
 * the rows it changes.
 */

export type CompRole = dbSchema.CompStaffRow['role'];
export type CompExecutor = typeof db | DbTransaction;

export function compNotFound(): GraphQLError {
  return new GraphQLError('Comp not found', { extensions: { code: 'NOT_FOUND' } });
}

export function compForbidden(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'FORBIDDEN' } });
}

/** A write refused because of where the comp or category stands. */
export function compConflict(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'CONFLICT' } });
}

export function compBadInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

/** Writes refuse while the `gym-comps` flag is off. Reads answer null or empty instead. */
export async function requireCompsEnabled(): Promise<void> {
  if (!(await isGymCompsEnabled())) {
    throw new GraphQLError("Comps aren't available yet.", { extensions: { code: 'FEATURE_DISABLED' } });
  }
}

/** The signed-in caller's id, for writes. */
export function requireCompCaller(ctx: ConnectionContext): string {
  requireAuthenticated(ctx);
  if (!ctx.userId) {
    throw new Error('Authentication required to perform this operation');
  }
  return ctx.userId;
}

/**
 * The caller's role on a comp, or null when they have none. A comp whose gym
 * was merged is run by the surviving gym's staff; a deleted gym has none.
 */
export async function resolveCompRole(
  comp: Pick<CompRow, 'id' | 'gymId'>,
  userId: string | null | undefined,
  executor: CompExecutor = db,
): Promise<CompRole | null> {
  if (!userId) {
    return null;
  }
  const [staffRow] = await executor
    .select({ role: dbSchema.compStaff.role })
    .from(dbSchema.compStaff)
    .where(and(eq(dbSchema.compStaff.compId, comp.id), eq(dbSchema.compStaff.userId, userId)))
    .limit(1);
  if (staffRow?.role === 'host') {
    return 'host';
  }
  const [gym] = await executor.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, comp.gymId)).limit(1);
  const canonicalGym = gym ? await resolveCanonicalGym(gym, executor) : null;
  if (canonicalGym && (await userCanEditGym(canonicalGym, userId, executor))) {
    return 'host';
  }
  return staffRow?.role ?? null;
}

type LockMode = 'update' | 'share';

async function selectComp(executor: CompExecutor, compUuid: string, lock?: LockMode): Promise<CompRow | undefined> {
  const query = executor.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1);
  const [comp] = lock ? await query.for(lock) : await query;
  return comp;
}

/**
 * The comp and the caller's role, for hosts and judges. Anyone else gets
 * "Comp not found", so a draft's existence never leaks. Pass `lock` inside a
 * transaction to hold the comp row while the write runs.
 */
export async function requireCompStaff(
  compUuid: string,
  userId: string,
  executor: CompExecutor = db,
  options: { lock?: LockMode } = {},
): Promise<{ comp: CompRow; role: CompRole }> {
  const comp = await selectComp(executor, compUuid, options.lock);
  if (!comp) {
    throw compNotFound();
  }
  const role = await resolveCompRole(comp, userId, executor);
  if (!role) {
    throw compNotFound();
  }
  return { comp, role };
}

/** `requireCompStaff`, then refuse judges: they score, and change no setup. */
export async function requireCompHost(
  compUuid: string,
  userId: string,
  executor: CompExecutor = db,
  options: { lock?: LockMode } = {},
): Promise<CompRow> {
  const { comp, role } = await requireCompStaff(compUuid, userId, executor, options);
  if (role !== 'host') {
    throw compForbidden('Judges score the comp; only hosts change its setup.');
  }
  return comp;
}

/** Setup writes refuse once a comp is cancelled. */
export function assertCompOpenForSetup(comp: Pick<CompRow, 'status'>): void {
  if (comp.status === 'cancelled') {
    throw compConflict('This comp is cancelled.');
  }
}

/** The uuid of the comp a category belongs to, or null when there is no such category. */
export async function compUuidOfCategory(executor: CompExecutor, categoryUuid: string): Promise<string | null> {
  const [row] = await executor
    .select({ compUuid: dbSchema.comps.uuid })
    .from(dbSchema.compCategories)
    .innerJoin(dbSchema.comps, eq(dbSchema.comps.id, dbSchema.compCategories.compId))
    .where(eq(dbSchema.compCategories.uuid, categoryUuid))
    .limit(1);
  return row?.compUuid ?? null;
}

/** Who a category write is for: hosts only, or any staff (check-in). */
export type CategoryWriter = 'host' | 'staff';

/**
 * For a category write inside a transaction: the comp row held for share (so
 * the comp cannot be cancelled underneath), the caller's role checked, and the
 * category row held for update. Lock order is always comp, then category.
 */
export async function lockCategoryForWrite(
  tx: DbTransaction,
  categoryUuid: string,
  userId: string,
  writer: CategoryWriter,
): Promise<{ comp: CompRow; category: CompCategoryRow; role: CompRole }> {
  const compUuid = await compUuidOfCategory(tx, categoryUuid);
  if (!compUuid) {
    throw compNotFound();
  }
  const { comp, role } =
    writer === 'host'
      ? { comp: await requireCompHost(compUuid, userId, tx, { lock: 'share' }), role: 'host' as const }
      : await requireCompStaff(compUuid, userId, tx, { lock: 'share' });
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
  return { comp, category, role };
}

/** Ladder, division and category-field changes happen only while the category is a draft. */
export function assertCategoryDraft(category: Pick<CompCategoryRow, 'status'>): void {
  if (category.status !== 'draft') {
    throw compConflict('Move this category back to draft to change its setup.');
  }
}

/**
 * Moves a category's revision on. `revision` is the compare-and-set token for
 * running the category (start, advance a rung, pause, end): it moves on when
 * the category's own fields, its divisions or its ladder change, and with every
 * control move. Entrant writes (adds, names, running order, check-in) leave it,
 * so a check-in during a live category never fails the host's next move.
 */
export async function bumpCategoryRevision(tx: DbTransaction, categoryId: number): Promise<void> {
  await tx
    .update(dbSchema.compCategories)
    .set({
      revision: sqlIncrement(dbSchema.compCategories.revision),
      updatedAt: new Date(),
    })
    .where(eq(dbSchema.compCategories.id, categoryId));
}

/** Every write to a comp row or its list of categories moves its revision on. */
export async function bumpCompRevision(
  tx: DbTransaction,
  compId: number,
  changes: Partial<typeof dbSchema.comps.$inferInsert> = {},
): Promise<void> {
  await tx
    .update(dbSchema.comps)
    .set({ ...changes, revision: sqlIncrement(dbSchema.comps.revision), updatedAt: new Date() })
    .where(eq(dbSchema.comps.id, compId));
}

function sqlIncrement(column: AnyColumn) {
  return sql`${column} + 1`;
}
