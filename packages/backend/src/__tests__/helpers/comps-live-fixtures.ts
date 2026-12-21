import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  CompControlResult,
  CompScoreEventInput,
  RecordCompScoreEventsResult,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { compMutations } from '../../graphql/resolvers/comps';
import {
  COMP_USERS,
  authCtx,
  categoryOf,
  createCompWithCategory,
  insertClimb,
  insertPlaylist,
  type CompSeed,
} from './comps-fixtures';

/**
 * A category ready to run, built through the setup API (comps-live-*.test.ts):
 * a ladder of climbs, optional spares, one division, a judge, and a roster
 * where each climber's name is shown or not as the test asks.
 */

export type LiveWorld = {
  compUuid: string;
  categoryUuid: string;
  divisionUuid: string;
  /** Primary rung uuids, by position. */
  rungs: string[];
  /** Spare rung uuids by the position they stand in for. */
  spares: Record<number, string[]>;
  /** Entrant uuids by screen name. */
  entrants: Record<string, string>;
};

export type LiveWorldOptions = {
  climbs?: number;
  /** Positions that get one spare each. */
  sparesAt?: number[];
  /** Climbers whose names may be shown. */
  consenting?: string[];
  /** Climbers whose names may not be shown. */
  private?: string[];
  lives?: number;
  /** Start the category once it is ready. */
  start?: boolean;
};

export const owner = (): ConnectionContext => authCtx(COMP_USERS.owner);
export const judge = (): ConnectionContext => authCtx(COMP_USERS.judge);

export async function categoryRevision(categoryUuid: string): Promise<number> {
  const [row] = await db
    .select({ revision: dbSchema.compCategories.revision })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return row.revision;
}

export type ControlMoveName =
  | 'startCompCategory'
  | 'advanceCompRung'
  | 'pauseCompCategory'
  | 'resumeCompCategory'
  | 'swapCompRung'
  | 'skipCompRung'
  | 'endCompCategory'
  | 'reopenCompCategory'
  | 'publishCompCategory';

/** A control move at the category's current revision, as a console that saw the latest state. */
export async function control(
  move: ControlMoveName,
  categoryUuid: string,
  ctx: ConnectionContext = owner(),
  expectedRevision?: number,
): Promise<CompControlResult> {
  const revision = expectedRevision ?? (await categoryRevision(categoryUuid));
  return compMutations[move](null, { input: { categoryUuid, expectedRevision: revision } }, ctx);
}

export function top(entrantUuid: string, rungUuid: string, id: string = uuidv4()): CompScoreEventInput {
  return { id, kind: 'top', entrantUuid, rungUuid };
}

export function fall(entrantUuid: string, rungUuid: string, id: string = uuidv4()): CompScoreEventInput {
  return { id, kind: 'fall', entrantUuid, rungUuid };
}

export function voidOf(targetEventId: string, id: string = uuidv4()): CompScoreEventInput {
  return { id, kind: 'void', targetEventId };
}

export function score(
  categoryUuid: string,
  events: CompScoreEventInput[],
  ctx: ConnectionContext = judge(),
): Promise<RecordCompScoreEventsResult> {
  return compMutations.recordCompScoreEvents(null, { categoryUuid, events }, ctx);
}

async function addRoster(categoryUuid: string, divisionUuid: string, names: string[], nameConsent: boolean) {
  if (names.length === 0) {
    return;
  }
  await compMutations.addCompEntrants(
    null,
    { input: { categoryUuid, nameConsent, entrants: names.map((screenName) => ({ divisionUuid, screenName })) } },
    owner(),
  );
}

/** A comp scheduled to start in an hour, with one category ready to run (or started). */
export async function liveWorld(seed: CompSeed, options: LiveWorldOptions = {}): Promise<LiveWorld> {
  const { climbs = 3, sparesAt = [], consenting = ['Ana', 'Ben'], lives } = options;
  const startsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const { comp, category } = await createCompWithCategory(seed, { startsAt });
  const climbUuids = [];
  for (let index = 1; index <= climbs; index += 1) {
    climbUuids.push(await insertClimb({ name: `R${index}` }));
  }
  const playlist = await insertPlaylist(COMP_USERS.owner, climbUuids);
  const imported = await compMutations.importCompLadder(
    null,
    { input: { categoryUuid: category.uuid, playlistUuid: playlist.uuid } },
    owner(),
  );
  const primaries = categoryOf(imported.comp, category.uuid).rungs.filter((rung) => !rung.spareOfRungUuid);
  for (const position of sparesAt) {
    const spareClimb = await insertClimb({ name: `S${position}` });
    await compMutations.addCompSpareRung(
      null,
      { input: { rungUuid: primaries[position - 1].uuid, climbUuid: spareClimb } },
      owner(),
    );
  }
  if (lives !== undefined) {
    await compMutations.updateCompCategory(null, { input: { categoryUuid: category.uuid, lives } }, owner());
  }
  const withDivision = await compMutations.addCompDivision(
    null,
    { input: { categoryUuid: category.uuid, name: 'Open' } },
    owner(),
  );
  const divisionUuid = categoryOf(withDivision, category.uuid).divisions[0].uuid;
  await compMutations.addCompJudge(null, { compUuid: comp.uuid, userId: COMP_USERS.judge }, owner());
  await addRoster(category.uuid, divisionUuid, consenting, true);
  await addRoster(category.uuid, divisionUuid, options.private ?? [], false);
  await compMutations.setCompCategoryReady(null, { categoryUuid: category.uuid, ready: true }, owner());
  const scheduled = await compMutations.scheduleComp(null, { compUuid: comp.uuid }, owner());
  const setup = categoryOf(scheduled, category.uuid);
  const spares: Record<number, string[]> = {};
  for (const rung of setup.rungs) {
    if (rung.spareOfRungUuid) {
      (spares[rung.position] ??= []).push(rung.uuid);
    }
  }
  const world: LiveWorld = {
    compUuid: comp.uuid,
    categoryUuid: category.uuid,
    divisionUuid,
    rungs: setup.rungs.filter((rung) => !rung.spareOfRungUuid).map((rung) => rung.uuid),
    spares,
    entrants: Object.fromEntries(setup.entrants.map((entrant) => [entrant.screenName, entrant.uuid])),
  };
  if (options.start) {
    await control('startCompCategory', world.categoryUuid);
  }
  return world;
}

/** Make a category look idle since `at`: what the stale sweep reads. */
export async function setCategoryActivity(categoryUuid: string, at: Date): Promise<void> {
  await db.update(dbSchema.compCategories).set({ updatedAt: at }).where(eq(dbSchema.compCategories.uuid, categoryUuid));
}

export async function rungStates(categoryUuid: string): Promise<Record<string, string>> {
  const rows = await db
    .select({ uuid: dbSchema.compRungs.uuid, state: dbSchema.compRungs.state })
    .from(dbSchema.compRungs)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compRungs.categoryId))
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return Object.fromEntries(rows.map((row) => [row.uuid, row.state]));
}
