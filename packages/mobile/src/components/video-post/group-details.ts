import type { PlaceOnDetails } from './SendDetails';

type Placed = { id: string; name: string; place: PlaceOnDetails };

function groupBy(sends: readonly Placed[], keyOf: (send: Placed) => string): Placed[][] {
  const groups = new Map<string, Placed[]>();
  for (const send of sends) {
    const key = keyOf(send);
    groups.set(key, [...(groups.get(key) ?? []), send]);
  }
  return [...groups.values()];
}

/** One row for everybody who can watch the same. */
export const byWatchers = (sends: readonly Placed[]) => groupBy(sends, ({ place }) => place.watchers);

/** Which answer a send got its board with. Sends that were never answered here have none. */
export type BoardPicks = ReadonlyMap<string, string>;

/** One answer, for every send of the row that it was given on. */
export const withPick = (picks: BoardPicks, ids: readonly string[]): BoardPicks => {
  const answer = [...ids].sort().join();
  return new Map([...picks, ...ids.map((id) => [id, answer] as const)]);
};

/**
 * One row for the same answer to the same question. Two answers that came out the same stay two rows, or changing one
 * of them would change the other as well. What has neither a board nor a size to pick has no row.
 */
export const byBoard = (sends: readonly Placed[], picks: BoardPicks) =>
  groupBy(
    sends.filter(({ place }) => place.boards !== null),
    ({ id, place: { boardName, layoutId, boards } }) =>
      JSON.stringify([
        picks.get(id) ?? null,
        boardName,
        // Two layouts can share the ids of their sizes, and the row names the layout.
        layoutId ?? null,
        boards?.chosenUuid ?? String(boards?.chosenUuid),
        boards?.chosenSizeId ?? null,
        boards?.boards.map(({ uuid }) => uuid).sort(),
        boards?.sizes?.map(({ id }) => id).sort(),
      ]),
  );
