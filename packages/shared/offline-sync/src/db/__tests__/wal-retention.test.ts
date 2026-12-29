import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enqueue } from '../../mutation-queue/queue';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { runMigrations } from '../migrations';
import { applyBulkImportPragmas, beginImmediateWrite, configureMainConnection } from '../pragmas';

const RETAINED_BYTES = 16 * 1024 * 1024;

describe('WAL retention after a catalogue import', () => {
  let directory: string;
  let file: string;
  let main: TestSqliteDb;

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'offline-wal-'));
    file = join(directory, 'boardsesh.db');
    main = createTestDatabase(file);
    await configureMainConnection(main);
  });

  afterEach(() => {
    main.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('configures each writer independently and leaves the attached snapshot alone', async () => {
    const limit = { journal_size_limit: RETAINED_BYTES };
    expect(await main.getFirstAsync('PRAGMA main.journal_size_limit')).toEqual(limit);
    await main.withExclusiveTransactionAsync(async (txn) => {
      await beginImmediateWrite(txn, 2500);
      expect(await txn.getFirstAsync('PRAGMA main.journal_size_limit')).toEqual(limit);
      expect(await txn.getFirstAsync('PRAGMA synchronous')).toEqual({ synchronous: 2 });
    });
    await main.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync("COMMIT; ATTACH ':memory:' AS snapshot; PRAGMA snapshot.journal_size_limit = 1024");
      await applyBulkImportPragmas(txn);
      await txn.execAsync('BEGIN');
      expect(await txn.getFirstAsync('PRAGMA main.journal_size_limit')).toEqual(limit);
      expect(await txn.getFirstAsync('PRAGMA snapshot.journal_size_limit')).toEqual({ journal_size_limit: 1024 });
      expect(await txn.getFirstAsync('PRAGMA synchronous')).toEqual({ synchronous: 1 });
    });
  });

  it('allows growth behind a reader, then reclaims the excess on reuse without losing a queued tick', async () => {
    await runMigrations(main);
    await main.execAsync('CREATE TABLE catalogue (id INTEGER PRIMARY KEY, revision INTEGER, content BLOB)');
    const reader = createTestDatabase(file);
    const importer = createTestDatabase(file);
    const walSize = () => statSync(`${file}-wal`).size;
    try {
      await applyBulkImportPragmas(importer);
      await reader.execAsync('BEGIN');
      const count = 'SELECT COUNT(*) AS climbs FROM catalogue';
      expect(await reader.getFirstAsync(count)).toEqual({ climbs: 0 });

      // Two replacements touch the same pages. The open read snapshot pins both batches.
      const replace = `WITH RECURSIVE ids(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM ids WHERE id < 2560)
        INSERT OR REPLACE INTO catalogue SELECT id, ?, zeroblob(3500) FROM ids`;
      await importer.runAsync(replace, 1);
      const firstBytes = walSize();
      await main.withExclusiveTransactionAsync(async (txn) => {
        await beginImmediateWrite(txn, 2500);
        await txn.runAsync("INSERT INTO boardsesh_ticks (uuid, status) VALUES ('tick', 'send')");
        await enqueue(txn, 'boardsesh_ticks', 'create', { uuid: 'tick', status: 'send' }, 'tick');
      });
      await importer.runAsync(replace, 2);
      const pinnedBytes = walSize();
      expect(pinnedBytes).toBeGreaterThan(firstBytes);
      expect(pinnedBytes).toBeGreaterThan(RETAINED_BYTES);
      expect(await reader.getFirstAsync(count)).toEqual({ climbs: 0 });
      await reader.execAsync('COMMIT');

      // The next commit can auto-checkpoint. The *following* writer can reset
      // the WAL. Keep all connections open so close-time cleanup cannot help.
      await importer.runAsync('UPDATE catalogue SET revision = 3 WHERE id = 1');
      await main.withExclusiveTransactionAsync(async (txn) => {
        await beginImmediateWrite(txn, 2500);
        await txn.runAsync('UPDATE catalogue SET revision = 3 WHERE id = 2');
      });
      expect(walSize()).toBeLessThanOrEqual(RETAINED_BYTES);
    } finally {
      importer.close();
      reader.close();
    }
    main.close();
    main = createTestDatabase(file);
    expect(await main.getAllAsync('SELECT uuid, status FROM boardsesh_ticks')).toEqual([
      { uuid: 'tick', status: 'send' },
    ]);
    expect(await main.getAllAsync('SELECT idempotency_key, status FROM pending_mutations')).toEqual([
      { idempotency_key: 'tick', status: 'pending' },
    ]);
    expect(await main.getFirstAsync('SELECT COUNT(*) AS total FROM catalogue WHERE revision = 2')).toEqual({
      total: 2558,
    });
  });
});
