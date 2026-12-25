// Chunk multi-row INSERTs to keep statement size bounded. Postgres has a hard
// limit of 65535 parameters per statement; the widest table we write here is
// `climbs` at 19 columns, so 1000 rows/statement = 19 000 params, well under
// the ceiling. Aurora caps each shared-sync response at ~2000 records total,
// so 1000 means ≤2 statements per batch per table even at the API page cap.
export const BATCH_SIZE = 1000;

export async function processBatches<T>(data: T[], processor: (batch: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < data.length; i += BATCH_SIZE) {
    await processor(data.slice(i, i + BATCH_SIZE));
  }
}
