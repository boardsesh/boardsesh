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
  lockCategoryForWrite,
  requireCompCaller,
  type CategoryWriter,
  requireCompHost,
  requireCompsEnabled,
} from './access';
import { notifyCompChanged } from './live-publish';
import { loadCompSetupById } from './staff-view';

/**
 * The frame every setup write runs in: the flag, a signed-in caller, the rate
 * limit, one transaction that locks what it changes and checks the caller is a
 * host, then the staff shape read after the commit. Every write also
 * publishes the comp's live snapshots after the commit (live-publish.ts), so a
 * check-in, a no-show or a late add reaches the kiosk, and drops the board's
 * cached upcoming comp.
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
  await notifyCompChanged(compId);
  return loadCompSetupById(compId, 'host');
}

export type CategoryWriteOptions = {
  /** Who may make the write. Hosts unless a caller says otherwise. */
  writer?: CategoryWriter;
  /**
   * Whether the write moves the category's revision on (see
   * `bumpCategoryRevision`). True for the category's fields, divisions and
   * ladder; false for entrant writes.
   */
  bumpsRevision?: boolean;
};

/**
 * A write to one category or its divisions, rungs or entrants. The comp row is
 * held for share and the category for update. `categoryUuidOf` finds the
 * category from what the caller named (a rung, a division, an entrant) without
 * locking. Returns the staff shape after the commit, as the caller sees it.
 */
export async function runCategoryWrite<Result = void>(
  ctx: ConnectionContext,
  categoryUuidOf: (tx: DbTransaction) => Promise<string | null>,
  work: (write: SetupWriteContext & { comp: CompRow; category: CompCategoryRow }) => Promise<Result>,
  options: CategoryWriteOptions = {},
): Promise<{ comp: CompSetup; result: Result }> {
  const { writer = 'host', bumpsRevision = true } = options;
  const userId = await beginSetupWrite(ctx);
  const { compId, role, result } = await db.transaction(async (tx) => {
    const categoryUuid = await categoryUuidOf(tx);
    if (!categoryUuid) {
      throw compNotFound();
    }
    const locked = await lockCategoryForWrite(tx, categoryUuid, userId, writer);
    const workResult = await work({ tx, userId, comp: locked.comp, category: locked.category });
    if (bumpsRevision) {
      await bumpCategoryRevision(tx, locked.category.id);
    }
    return { compId: locked.comp.id, role: locked.role, result: workResult };
  });
  await notifyCompChanged(compId);
  return { comp: await loadCompSetupById(compId, role), result };
}
