export type PendingLookups<Found = ReadonlySet<string>> = Map<string, { ids: Set<string>; found: Promise<Found> }>;

/**
 * Answer every lookup made under one key in the same pass with a single call.
 * graphql-js resolves the fields of a list one item and one field at a time;
 * like DataLoader, `lookup` runs after the promise jobs already queued, so every
 * sibling field and list item started in this pass has asked by then. Nothing
 * outlives the batch, so a privacy change applies to the next projection.
 * `Found` is whatever one call answers with: the set of ids that passed by
 * default, or a map from id to the value a field resolver reads.
 */
export function batchedLookup<Found = ReadonlySet<string>>(
  pending: PendingLookups<Found>,
  key: string,
  ids: Iterable<string | null | undefined>,
  lookup: (ids: string[]) => Promise<Found>,
): Promise<Found> {
  let batch = pending.get(key);
  if (!batch) {
    const batchIds = new Set<string>();
    const found = new Promise<Found>((resolve, reject) => {
      void Promise.resolve().then(() =>
        process.nextTick(() => {
          pending.delete(key);
          lookup([...batchIds]).then(resolve, reject);
        }),
      );
    });
    batch = { ids: batchIds, found };
    pending.set(key, batch);
  }
  for (const id of ids) {
    if (id) {
      batch.ids.add(id);
    }
  }
  return batch.found;
}
