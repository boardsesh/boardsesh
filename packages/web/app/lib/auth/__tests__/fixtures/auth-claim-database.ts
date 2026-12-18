export function authClaimDatabase(databaseRows: Map<unknown, unknown[] | Error>, insertedMarkers: Set<string>) {
  function readRows(table: unknown): unknown[] {
    const rows = databaseRows.get(table);
    if (rows instanceof Error) {
      throw rows;
    }
    return rows ?? [];
  }
  function query(table: unknown, joinedTables: unknown[]) {
    const limit = async () =>
      readRows(table).map((row) =>
        joinedTables.reduce<object>(
          (merged, joined) => ({ ...(readRows(joined)[0] as object | undefined), ...merged }),
          row as object,
        ),
      );
    return {
      leftJoin: (joined: unknown) => query(table, [...joinedTables, joined]),
      where: () => ({ orderBy: () => ({ limit }), limit }),
    };
  }
  function insert() {
    return {
      values: (row: { identifier: string; token: string }) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (insertedMarkers.has(row.identifier)) {
              return [];
            }
            insertedMarkers.add(row.identifier);
            return [{ token: row.token }];
          },
        }),
      }),
    };
  }
  return { getDb: () => ({ select: () => ({ from: (table: unknown) => query(table, []) }), insert }) };
}
