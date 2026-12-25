import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbs, playlistClimbs, playlists } from '@boardsesh/db/schema';

/**
 * What the climb names in an Aurora file can mean. Logs and circuits in the file only have a
 * name, and several climbs can share one.
 */
export type ClimbNameMatches = {
  /** The climb the ranking picks for a name. */
  ranked: ReadonlyMap<string, string>;
  /** All climbs a name could mean that the climber has a log on, or that are in one of the file's circuits. */
  inUse: ReadonlyMap<string, ReadonlySet<string>>;
  /** The name in the file of each climb that has another one in Boardsesh, by the climb's id. */
  namesInFile: ReadonlyMap<string, string>;
};

/** Climbs a new log or circuit entry may go on: no drafts or unlisted climbs of somebody else. */
export const isClimbOpenTo = (userId: string) =>
  or(
    and(
      or(eq(boardClimbs.isDraft, false), isNull(boardClimbs.isDraft)),
      or(eq(boardClimbs.isListed, true), isNull(boardClimbs.userId)),
    ),
    eq(boardClimbs.userId, userId),
  );

/**
 * The climb that a log or circuit in the file means by `nameInFile`: the one it is on already,
 * or else the one the ranking picks. The ranking changes when a climb gets sends, is published
 * or renamed, and then an import would write the same log again on another climb (#9236).
 */
export function pickClimb(
  { ranked, inUse }: ClimbNameMatches,
  nameInFile: string,
  isAlreadyOn: (climbUuid: string) => boolean,
): string | undefined {
  const rankedClimb = ranked.get(nameInFile);
  if (rankedClimb !== undefined && isAlreadyOn(rankedClimb)) {
    return rankedClimb;
  }
  const [climbItIsOn] = [...(inUse.get(nameInFile) ?? [])].filter(isAlreadyOn).sort();
  return climbItIsOn ?? rankedClimb;
}

/**
 * The climb that each name in a circuit means, see {@link pickClimb}. A climb renamed in Boardsesh
 * answers to two names. When the circuit has both, the one it has in the file comes first, since
 * the other one is another climb.
 */
export function matchCircuit(
  matches: ClimbNameMatches,
  climbNames: readonly string[],
  climbsInCircuit: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const namesInCircuit = new Set(climbNames);
  const climbsByName = new Map<string, string>();
  for (const climbName of namesInCircuit) {
    const climbUuid = pickClimb(matches, climbName, (candidateUuid) => {
      const nameInFile = matches.namesInFile.get(candidateUuid) ?? climbName;
      return climbsInCircuit.has(candidateUuid) && (nameInFile === climbName || !namesInCircuit.has(nameInFile));
    });
    if (climbUuid) {
      climbsByName.set(climbName, climbUuid);
    }
  }
  // The ranking can pick it for its other name as well. That name is then one that was not found.
  for (const [climbName, climbUuid] of climbsByName) {
    const nameInFile = matches.namesInFile.get(climbUuid) ?? climbName;
    if (nameInFile !== climbName && climbsByName.get(nameInFile) === climbUuid) {
      climbsByName.delete(climbName);
    }
  }
  return climbsByName;
}

/**
 * The climbs that circuits from an earlier import have now, by the circuit's `aurora_id`. One that
 * somebody else has hidden or unlisted since is left out, so the ranking decides again for it.
 */
export async function findClimbsInCircuits(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  circuitAuroraIds: string[],
): Promise<Map<string, Set<string>>> {
  const climbsByCircuit = new Map<string, Set<string>>();
  if (circuitAuroraIds.length === 0) {
    return climbsByCircuit;
  }

  const entries = await db
    .select({ circuitAuroraId: playlists.auroraId, climbUuid: playlistClimbs.climbUuid })
    .from(playlists)
    .innerJoin(playlistClimbs, eq(playlistClimbs.playlistId, playlists.id))
    .innerJoin(boardClimbs, eq(boardClimbs.uuid, playlistClimbs.climbUuid))
    .where(and(inArray(playlists.auroraId, circuitAuroraIds), isClimbOpenTo(userId)));
  for (const { circuitAuroraId, climbUuid } of entries) {
    if (circuitAuroraId) {
      climbsByCircuit.set(circuitAuroraId, (climbsByCircuit.get(circuitAuroraId) ?? new Set()).add(climbUuid));
    }
  }
  return climbsByCircuit;
}
