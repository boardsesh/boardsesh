import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as DbQueries from '@boardsesh/db/queries';
import type * as InferredSessions from '@boardsesh/db/queries/sessions/inferred';
import type * as TickWrites from './json-import-tick-writes';

const correctFlashStatusForUser = vi.hoisted(() => vi.fn());

vi.mock('./flash-status-correction', () => ({ correctFlashStatusForUser }));
vi.mock('./json-import-tick-writes', async (importActual) => ({
  ...(await importActual<typeof TickWrites>()),
  batchInsertTicks: vi.fn(async () => []),
  getExistingTickKeys: vi.fn(async () => ({ keys: new Set(), auroraIds: new Set(), climbUuids: new Set() })),
}));
vi.mock('@boardsesh/db/queries', async (importActual) => ({
  ...(await importActual<typeof DbQueries>()),
  climbOpinionWritesEnabled: () => false,
  lockUserTicksForImport: vi.fn(async () => undefined),
  recomputeClimbStatsBulk: vi.fn(async () => undefined),
}));
vi.mock('@boardsesh/db/queries/sessions/inferred', async (importActual) => ({
  ...(await importActual<typeof InferredSessions>()),
  reconcileImportedTicks: vi.fn(async () => undefined),
}));

const { auroraExportSchema, importJsonExportData } = await import('./json-import');

type ImportDb = Parameters<typeof importJsonExportData>[0];
const db = { transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db) } as unknown as ImportDb;
const emptyExport = auroraExportSchema.parse({ user: { username: 'climber' } });

afterEach(() => vi.restoreAllMocks());

describe('the last step of an import', () => {
  it('says nothing when it works', async () => {
    correctFlashStatusForUser.mockResolvedValue(undefined);
    const result = await importJsonExportData(db, 'climber-1', 'kilter', emptyExport);
    expect(result.partialError).toBeUndefined();
  });

  it('tells the climber what is left to do when it fails, and logs the failure', async () => {
    const failedQuery = new Error('Failed query: update "boardsesh_ticks"\nparams: climber-1');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    correctFlashStatusForUser.mockRejectedValue(failedQuery);

    const result = await importJsonExportData(db, 'climber-1', 'kilter', emptyExport);

    expect(result.partialError).toBe(
      "Your logbook is saved, but we couldn't work out which sends were flashes, so import the same file again.",
    );
    expect(logged).toHaveBeenCalledWith(expect.any(String), failedQuery);
  });
});

describe('the length of a climb name', () => {
  const accepts = (name: string) =>
    auroraExportSchema.safeParse({
      user: { username: 'climber' },
      climbs: [{ name, layout: 'Kilter Board Original', created_at: '2026-01-02', holds: [] }],
    }).success;

  it('takes the longest name in the Kilter catalogue', () => {
    expect(accepts('\u{1F38C}'.repeat(1321))).toBe(true);
  });

  it.each(['x', '\u{1F38C}'])('stops after 2,000 characters of %s', (character) => {
    expect(accepts(character.repeat(2000))).toBe(true);
    expect(accepts(character.repeat(2001))).toBe(false);
  });
});
