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

/** One row for the same answer to the same question. What they can't pick a board for has no row. */
export const byBoard = (sends: readonly Placed[]) =>
  groupBy(
    sends.filter(({ place }) => place.boards !== null),
    ({ place: { boardName, boards } }) =>
      JSON.stringify([
        boardName,
        boards?.chosenUuid ?? String(boards?.chosenUuid),
        boards?.boards.map(({ uuid }) => uuid).sort(),
      ]),
  );
