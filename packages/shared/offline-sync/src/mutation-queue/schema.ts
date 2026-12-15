import type { SqlExecutor } from '../database';
import { SPRAY_GRADE_REQUIRED } from './graphql-errors';
import { ensureOfflineWriteDeliveryJournal } from './delivery-journal';

export const MUTATION_QUEUE_SCHEMA = `
CREATE TABLE IF NOT EXISTS pending_mutations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 10,
  last_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
);
`;

export async function ensureMutationQueueTable(db: SqlExecutor): Promise<void> {
  await db.execAsync(MUTATION_QUEUE_SCHEMA);
  await ensureMutationQueueDependencies(db);
  await ensureOfflineWriteDeliveryJournal(db);
}

/** Also used by the versioned migration, including databases created by older bundles. */
export async function ensureMutationQueueDependencies(db: SqlExecutor): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(pending_mutations)');
  const columnNames = new Set(columns.map((column) => column.name));
  for (const columnName of ['entity_key', 'depends_on_key']) {
    if (!columnNames.has(columnName)) {
      await db.execAsync(`ALTER TABLE pending_mutations ADD COLUMN ${columnName} TEXT;`);
    }
  }
  await db.execAsync('CREATE INDEX IF NOT EXISTS idx_pending_mutations_entity ON pending_mutations (entity_key, id);');
  await db.execAsync(
    'CREATE INDEX IF NOT EXISTS idx_pending_mutations_dependency ON pending_mutations (depends_on_key);',
  );
}

// An update cannot run until its predecessor leaves the queue. Park the
// entire dependent chain on rejection, so it neither overrides pulled votes
// nor blocks discard indefinitely. Retrying the failed root restores FIFO.
// Grade-required sends have a separate in-place correction path.
const tickDescendants = `WITH RECURSIVE edits(key) AS (
  SELECT NEW.idempotency_key
  UNION
  SELECT child.idempotency_key FROM pending_mutations child JOIN edits ON child.depends_on_key = edits.key
    WHERE child.table_name = 'boardsesh_ticks' AND child.operation = 'update'
) SELECT key FROM edits`;

export const TICK_FAILURE_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS park_tick_edits AFTER UPDATE OF status ON pending_mutations
WHEN NEW.table_name = 'boardsesh_ticks' AND NEW.status = 'dead_letter'
  AND NEW.last_error IS NOT '${SPRAY_GRADE_REQUIRED}' AND NEW.last_error IS NOT 'BLOCKED_TICK_EDIT'
BEGIN
  UPDATE pending_mutations SET status = 'dead_letter', last_error = 'BLOCKED_TICK_EDIT'
   WHERE status = 'pending' AND idempotency_key IN (${tickDescendants});
END;
CREATE TRIGGER IF NOT EXISTS resume_tick_edits AFTER UPDATE OF status ON pending_mutations
WHEN NEW.table_name = 'boardsesh_ticks' AND OLD.status = 'dead_letter' AND NEW.status = 'pending'
  AND OLD.last_error IS NOT 'BLOCKED_TICK_EDIT'
BEGIN
  UPDATE pending_mutations SET status = 'pending', retry_count = 0, last_error = NULL
   WHERE status = 'dead_letter' AND last_error = 'BLOCKED_TICK_EDIT' AND idempotency_key IN (${tickDescendants});
END;
-- Repair chains left by an older bundle without touching unrelated writes.
UPDATE pending_mutations SET status = 'dead_letter'
 WHERE table_name = 'boardsesh_ticks' AND status = 'dead_letter'
 AND EXISTS (SELECT 1 FROM pending_mutations child WHERE child.depends_on_key = pending_mutations.idempotency_key
   AND child.table_name = 'boardsesh_ticks' AND child.status = 'pending');
`;
