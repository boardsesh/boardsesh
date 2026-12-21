import { eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import {
  AddCompEntrantInputSchema,
  AddCompEntrantsInputSchema,
  SetCompEntrantStatusArgsSchema,
  SetCompRunningOrderArgsSchema,
  UpdateCompEntrantInputSchema,
  UUIDSchema,
} from '../../../validation/schemas';
import { validateInput } from '../shared/helpers';
import { compBadInput, compConflict } from './access';
import {
  assertCategoryIn,
  categoryUuidOfEntrant,
  deleteEntrantBeforeStart,
  insertEntrants,
  loadDivisionsForEntry,
  loadEntrant,
  OPEN_STATUSES,
  SETUP_STATUSES,
} from './entrant-writes';
import { runCategoryWrite, type CategoryWriteOptions } from './setup-writes';

/**
 * Writes to a category's entrants (docs/product/gym-comps.md, "Entrants").
 * Hosts type the names; climbers join themselves in entry-mutations.ts. When
 * each write is allowed:
 *
 * - Add a climber (hosts): until the category finishes. Once it is live, only
 *   while their division's start rung has not been lit (a late entry before
 *   their first climb).
 * - Change a name or the consent, or the running order (hosts): until the
 *   category finishes.
 * - Change a division or remove a climber (hosts): draft or ready.
 * - Check in, mark a no-show, or back to registered (hosts and judges): until
 *   the category finishes.
 *
 * None of them moves the category's revision: that token guards running the
 * category, and a check-in must never make the host's next move fail.
 */

type InputArgs = { input: unknown };

const HOST_ENTRANT_WRITE: CategoryWriteOptions = { bumpsRevision: false };
const STAFF_ENTRANT_WRITE: CategoryWriteOptions = { bumpsRevision: false, writer: 'staff' };

async function addCompEntrant(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompEntrantInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    ({ tx, category }) =>
      insertEntrants(tx, category, validated.nameConsent, [
        { divisionUuid: validated.divisionUuid, screenName: validated.screenName },
      ]),
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function addCompEntrants(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(AddCompEntrantsInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    ({ tx, category }) => insertEntrants(tx, category, validated.nameConsent, validated.entrants),
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function updateCompEntrant(_: unknown, { input }: InputArgs, ctx: ConnectionContext) {
  const validated = validateInput(UpdateCompEntrantInputSchema, input, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, validated.entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrant = await loadEntrant(tx, category, validated.entrantUuid);
      const changes: Partial<typeof dbSchema.compEntrants.$inferInsert> = {};
      if (validated.screenName !== undefined) {
        changes.screenName = validated.screenName;
      }
      if (validated.nameConsent !== undefined) {
        changes.nameConsent = validated.nameConsent;
      }
      if (validated.divisionUuid !== undefined) {
        assertCategoryIn(category, SETUP_STATUSES, 'A climber changes division only before the category starts.');
        const division = (await loadDivisionsForEntry(tx, category)).get(validated.divisionUuid);
        if (!division) {
          throw compBadInput('Pick a division of this category.');
        }
        changes.divisionId = division.id;
      }
      if (Object.keys(changes).length > 0) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, entrant.id));
      }
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function setCompRunningOrder(
  _: unknown,
  args: { categoryUuid: string; entrantUuids: string[] },
  ctx: ConnectionContext,
) {
  const validated = validateInput(SetCompRunningOrderArgsSchema, args, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    async () => validated.categoryUuid,
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrants = await tx
        .select({ id: dbSchema.compEntrants.id, uuid: dbSchema.compEntrants.uuid })
        .from(dbSchema.compEntrants)
        .where(eq(dbSchema.compEntrants.categoryId, category.id));
      const idByUuid = new Map(entrants.map((entrant) => [entrant.uuid, entrant.id]));
      if (
        validated.entrantUuids.length !== entrants.length ||
        validated.entrantUuids.some((uuid) => !idByUuid.has(uuid))
      ) {
        throw compBadInput('Send every climber in the category, each once.');
      }
      for (const [index, entrantUuid] of validated.entrantUuids.entries()) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ runningOrder: index + 1, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, idByUuid.get(entrantUuid)!));
      }
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

async function setCompEntrantStatus(_: unknown, args: { entrantUuid: string; status: string }, ctx: ConnectionContext) {
  const validated = validateInput(SetCompEntrantStatusArgsSchema, args, 'input');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, validated.entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, OPEN_STATUSES, 'This category has finished.');
      const entrant = await loadEntrant(tx, category, validated.entrantUuid);
      if (entrant.status === 'withdrawn') {
        throw compConflict('This climber withdrew. Undo it from the score history instead.');
      }
      if (entrant.status !== validated.status) {
        await tx
          .update(dbSchema.compEntrants)
          .set({ status: validated.status, updatedAt: new Date() })
          .where(eq(dbSchema.compEntrants.id, entrant.id));
      }
    },
    STAFF_ENTRANT_WRITE,
  );
  return comp;
}

async function removeCompEntrant(_: unknown, args: { entrantUuid: string }, ctx: ConnectionContext) {
  const entrantUuid = validateInput(UUIDSchema, args.entrantUuid, 'entrantUuid');
  const { comp } = await runCategoryWrite(
    ctx,
    (tx) => categoryUuidOfEntrant(tx, entrantUuid),
    async ({ tx, category }) => {
      assertCategoryIn(category, SETUP_STATUSES, 'Mark the climber as a no-show instead: the category has started.');
      await deleteEntrantBeforeStart(tx, category, await loadEntrant(tx, category, entrantUuid));
    },
    HOST_ENTRANT_WRITE,
  );
  return comp;
}

export const compEntrantMutations = {
  addCompEntrant,
  addCompEntrants,
  updateCompEntrant,
  setCompRunningOrder,
  setCompEntrantStatus,
  removeCompEntrant,
};
