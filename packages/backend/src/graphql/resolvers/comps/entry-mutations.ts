import { and, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CompEntryClaimToken, MyCompEntry } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompCategoryRow, CompEntrantRow, CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import { signCompEntryClaim, verifyCompEntryClaim } from '../../../services/comp-logbook/claim-token';
import { enqueueCompLogbookWrite } from '../../../services/comp-logbook/enqueue';
import { CompEntryClaimTokenSchema, JoinCompInputSchema, UUIDSchema } from '../../../validation/schemas';
import { applyRateLimit, validateInput } from '../shared/helpers';
import {
  assertCompOpenForSetup,
  compBadInput,
  compConflict,
  compNotFound,
  compUuidOfCategory,
  requireCompCaller,
  requireCompsEnabled,
  requireCompStaff,
} from './access';
import {
  categoryUuidOfEntrant,
  deleteEntrantBeforeStart,
  insertEntrants,
  loadEntrant,
  SETUP_STATUSES,
} from './entrant-writes';
import { notifyCompChanged } from './live-publish';
import { viewerCanSeePublicComp } from './public-view';

/**
 * A climber's own comp entry (docs/product/gym-comps.md, "Joining a comp" and
 * "Claiming an entry"). Joining, or claiming an entry a host typed in, links
 * the entry to the climber's account, and that is their consent for the comp's
 * judges to log their goes into their logbook (services/comp-logbook).
 *
 * Lock order is every comp write's: the comp row for share, then the category
 * for update, so a join races neither a host's roster edit nor a control move.
 */

/** Per caller and minute, shared by joining, leaving and claiming. */
export const COMP_ENTRY_RATE_LIMIT = 20;
/** Per caller and minute: a judge handing out codes at the desk. */
export const COMP_CLAIM_TOKEN_RATE_LIMIT = 60;

const JOINABLE_COMP_STATUSES: readonly CompRow['status'][] = ['scheduled', 'live'];
const FINISHED_STATUSES: readonly CompCategoryRow['status'][] = ['finished', 'published'];

type Locked = { comp: CompRow; category: CompCategoryRow };

async function lockCategoryForEntry(tx: DbTransaction, categoryUuid: string): Promise<Locked> {
  const compUuid = await compUuidOfCategory(tx, categoryUuid);
  if (!compUuid) {
    throw compNotFound();
  }
  const [comp] = await tx.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1).for('share');
  const [category] = comp
    ? await tx
        .select()
        .from(dbSchema.compCategories)
        .where(and(eq(dbSchema.compCategories.uuid, categoryUuid), eq(dbSchema.compCategories.compId, comp.id)))
        .limit(1)
        .for('update')
    : [];
  if (!comp || !category) {
    throw compNotFound();
  }
  return { comp, category };
}

async function callerEntry(tx: DbTransaction, categoryId: number, userId: string): Promise<CompEntrantRow | undefined> {
  const [entrant] = await tx
    .select()
    .from(dbSchema.compEntrants)
    .where(and(eq(dbSchema.compEntrants.categoryId, categoryId), eq(dbSchema.compEntrants.userId, userId)))
    .limit(1);
  return entrant;
}

async function toMyCompEntry(tx: DbTransaction, locked: Locked, entrant: CompEntrantRow): Promise<MyCompEntry> {
  const [division] = await tx
    .select({ uuid: dbSchema.compDivisions.uuid })
    .from(dbSchema.compDivisions)
    .where(eq(dbSchema.compDivisions.id, entrant.divisionId))
    .limit(1);
  return {
    compUuid: locked.comp.uuid,
    categoryUuid: locked.category.uuid,
    entrantUuid: entrant.uuid,
    divisionUuid: division?.uuid ?? '',
    screenName: entrant.screenName,
    nameConsent: entrant.nameConsent,
    runningOrder: entrant.runningOrder,
    status: entrant.status,
  };
}

async function beginEntryWrite(ctx: ConnectionContext, rateLimit: number, operation: string): Promise<string> {
  await requireCompsEnabled();
  const userId = requireCompCaller(ctx);
  await applyRateLimit(ctx, rateLimit, operation);
  return userId;
}

async function joinComp(_: unknown, { input }: { input: unknown }, ctx: ConnectionContext): Promise<MyCompEntry> {
  const userId = await beginEntryWrite(ctx, COMP_ENTRY_RATE_LIMIT, 'compEntry');
  const validated = validateInput(JoinCompInputSchema, input, 'input');
  const { compId, entry } = await db.transaction(async (tx) => {
    const locked = await lockCategoryForEntry(tx, validated.categoryUuid);
    if (!(await viewerCanSeePublicComp(locked.comp, userId, tx))) {
      throw compNotFound();
    }
    if (!JOINABLE_COMP_STATUSES.includes(locked.comp.status)) {
      throw compConflict('This comp is not taking entries.');
    }
    if (await callerEntry(tx, locked.category.id, userId)) {
      throw compConflict('You are already in this category.');
    }
    // The host's late-add rule: until the category finishes, and once it runs only before the division's first climb.
    const [entrant] = await insertEntrants(tx, locked.category, validated.nameConsent, [
      { divisionUuid: validated.divisionUuid, screenName: validated.screenName, userId },
    ]);
    return { compId: locked.comp.id, entry: await toMyCompEntry(tx, locked, entrant) };
  });
  await notifyCompChanged(compId);
  return entry;
}

async function leaveComp(_: unknown, args: { categoryUuid: unknown }, ctx: ConnectionContext): Promise<boolean> {
  const userId = await beginEntryWrite(ctx, COMP_ENTRY_RATE_LIMIT, 'compEntry');
  const categoryUuid = validateInput(UUIDSchema, args.categoryUuid, 'categoryUuid');
  const outcome = await db.transaction(async (tx) => {
    const locked = await lockCategoryForEntry(tx, categoryUuid);
    const entrant = await callerEntry(tx, locked.category.id, userId);
    if (!entrant) {
      return null;
    }
    if (SETUP_STATUSES.includes(locked.category.status)) {
      await deleteEntrantBeforeStart(tx, locked.category, entrant);
    } else if (FINISHED_STATUSES.includes(locked.category.status)) {
      throw compConflict('This category is over, so your results stay. You can delete the ticks from your logbook.');
    } else if (entrant.status !== 'withdrawn') {
      // Running: scored entries are never deleted. The fold treats a withdrawn roster entry as out where they stopped.
      await tx
        .update(dbSchema.compEntrants)
        .set({ status: 'withdrawn', updatedAt: new Date() })
        .where(eq(dbSchema.compEntrants.id, entrant.id));
    }
    return locked.comp.id;
  });
  if (outcome === null) {
    return false;
  }
  await notifyCompChanged(outcome);
  return true;
}

async function claimCompEntry(_: unknown, args: { token: unknown }, ctx: ConnectionContext): Promise<MyCompEntry> {
  const userId = await beginEntryWrite(ctx, COMP_ENTRY_RATE_LIMIT, 'compEntry');
  const token = validateInput(CompEntryClaimTokenSchema, args.token, 'token');
  const claim = verifyCompEntryClaim(token);
  if (!claim) {
    throw compBadInput('This code has expired or is not valid. Ask a judge for a new one.');
  }
  const { compId, entry } = await db.transaction(async (tx) => {
    const categoryUuid = await categoryUuidOfEntrant(tx, claim.entrantUuid);
    if (!categoryUuid) {
      throw compNotFound();
    }
    const locked = await lockCategoryForEntry(tx, categoryUuid);
    assertCompOpenForSetup(locked.comp);
    const entrant = await loadEntrant(tx, locked.category, claim.entrantUuid);
    if (entrant.userId === userId) {
      return { compId: locked.comp.id, entry: await toMyCompEntry(tx, locked, entrant) };
    }
    if (entrant.userId !== null) {
      throw compConflict('This entry is already linked to an account.');
    }
    if (await callerEntry(tx, locked.category.id, userId)) {
      throw compConflict('You already have an entry in this category.');
    }
    const [linked] = await tx
      .update(dbSchema.compEntrants)
      .set({ userId, updatedAt: new Date() })
      .where(eq(dbSchema.compEntrants.id, entrant.id))
      .returning();
    if (FINISHED_STATUSES.includes(locked.category.status)) {
      // Claimed after the comp: their results go to their logbook now.
      await enqueueCompLogbookWrite(tx, locked.category.uuid);
    }
    return { compId: locked.comp.id, entry: await toMyCompEntry(tx, locked, linked) };
  });
  await notifyCompChanged(compId);
  return entry;
}

async function createCompEntryClaimToken(
  _: unknown,
  args: { entrantUuid: unknown },
  ctx: ConnectionContext,
): Promise<CompEntryClaimToken> {
  const userId = await beginEntryWrite(ctx, COMP_CLAIM_TOKEN_RATE_LIMIT, 'compClaimToken');
  const entrantUuid = validateInput(UUIDSchema, args.entrantUuid, 'entrantUuid');
  const categoryUuid = await categoryUuidOfEntrant(db, entrantUuid);
  const compUuid = categoryUuid ? await compUuidOfCategory(db, categoryUuid) : null;
  if (!compUuid) {
    throw compNotFound();
  }
  // Hosts and judges: whoever is at the desk when the climber turns up. Anyone else reads "not found".
  const { comp } = await requireCompStaff(compUuid, userId);
  assertCompOpenForSetup(comp);
  const [entrant] = await db
    .select({ userId: dbSchema.compEntrants.userId })
    .from(dbSchema.compEntrants)
    .where(eq(dbSchema.compEntrants.uuid, entrantUuid))
    .limit(1);
  if (!entrant) {
    throw compNotFound();
  }
  if (entrant.userId !== null) {
    throw compConflict('This entry is already linked to an account.');
  }
  const signed = signCompEntryClaim(entrantUuid);
  if (!signed) {
    throw new GraphQLError('Claim codes are not available right now.', {
      extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
    });
  }
  return { token: signed.token, expiresAt: signed.expiresAt.toISOString() };
}

export const compEntryMutations = { joinComp, leaveComp, claimCompEntry, createCompEntryClaimToken };
