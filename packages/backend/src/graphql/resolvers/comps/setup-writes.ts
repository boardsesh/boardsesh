import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CompSetup } from '@boardsesh/shared-schema/generated';
import type { CompCategoryRow, CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import { applyRateLimit } from '../shared/helpers';
import {
  assertCompOpenForSetup,
  bumpCategoryRevision,
  compNotFound,
  lockCategoryForHost,
  requireCompCaller,
  requireCompHost,
  requireCompsEnabled,
} from './access';
import { loadCompSetupById } from './staff-view';

/**
 * The frame every setup write runs in: the flag, a signed-in caller, the rate
 * limit, one transaction that locks what it changes and checks the caller is a
 * host, then the staff shape read after the commit.
 */

/** Per caller and minute, shared by every setup write. Pasting a roster counts once. */
export const COMP_SETUP_RATE_LIMIT = 120;
const COMP_SETUP_RATE_LIMIT_OPERATION = 'compSetup';

/** The most of each thing a comp holds. Generous for a real comp, small enough to keep every read cheap. */
export const COMP_LIMITS = {
  /** Draft, scheduled and live comps at one gym. */
  activeCompsPerGym: 20,
  categoriesPerComp: 10,
  divisionsPerCategory: 6,
  /** Rungs on the ladder, spares not counted. */
  rungsPerCategory: 60,
  sparesPerRung: 3,
  entrantsPerCategory: 200,
  judgesPerComp: 20,
} as const;

export type SetupWriteContext = { tx: DbTransaction; userId: string };

/** Checks every setup write makes before its transaction. Returns the caller's id. */
export async function beginSetupWrite(ctx: ConnectionContext): Promise<string> {
  await requireCompsEnabled();
  const userId = requireCompCaller(ctx);
  await applyRateLimit(ctx, COMP_SETUP_RATE_LIMIT, COMP_SETUP_RATE_LIMIT_OPERATION);
  return userId;
}

/**
 * A write to the comp row or its list of categories. `compRef` is the comp's
 * uuid, or finds it from what the caller named. The comp row is held for
 * update; `work` moves the revision on (`bumpCompRevision`) when it changes
 * anything. Returns the staff shape after the commit.
 */
export async function runCompWrite(
  ctx: ConnectionContext,
  compRef: string | ((tx: DbTransaction) => Promise<string | null>),
  work: (write: SetupWriteContext & { comp: CompRow }) => Promise<void>,
  options: { allowCancelled?: boolean } = {},
): Promise<CompSetup> {
  const userId = await beginSetupWrite(ctx);
  const compId = await db.transaction(async (tx) => {
    const compUuid = typeof compRef === 'string' ? compRef : await compRef(tx);
    if (!compUuid) {
      throw compNotFound();
    }
    const comp = await requireCompHost(compUuid, userId, tx, { lock: 'update' });
    if (!options.allowCancelled) {
      assertCompOpenForSetup(comp);
    }
    await work({ tx, userId, comp });
    return comp.id;
  });
  return loadCompSetupById(compId, 'host');
}

/**
 * A write to one category or its divisions, rungs or entrants. The comp row is
 * held for share and the category for update; the category's revision moves on
 * after `work`. `categoryUuidOf` finds the category from what the caller named
 * (a rung, a division, an entrant) without locking.
 */
export async function runCategoryWrite<Result = void>(
  ctx: ConnectionContext,
  categoryUuidOf: (tx: DbTransaction) => Promise<string | null>,
  work: (write: SetupWriteContext & { comp: CompRow; category: CompCategoryRow }) => Promise<Result>,
): Promise<{ comp: CompSetup; result: Result }> {
  const userId = await beginSetupWrite(ctx);
  const { compId, result } = await db.transaction(async (tx) => {
    const categoryUuid = await categoryUuidOf(tx);
    if (!categoryUuid) {
      throw compNotFound();
    }
    const { comp, category } = await lockCategoryForHost(tx, categoryUuid, userId);
    const workResult = await work({ tx, userId, comp, category });
    await bumpCategoryRevision(tx, category.id);
    return { compId: comp.id, result: workResult };
  });
  return { comp: await loadCompSetupById(compId, 'host'), result };
}
