import type { OfflineDatabase } from '@boardsesh/offline-sync';
import type { SaveTickInput, FavoriteInput } from '../../hooks/use-offline-mutations';

export const QA_USER_ID = 'offline-write-qa-user';
export const DEFAULT_IMPORT_ROWS = 369_000;

export type QaPhase = 'contention' | 'prepare-reload' | 'verify-reload';
export type QaRequest = { runId: string; phase: QaPhase; rows: number; receiptPort?: number };
export type QaDatabase = OfflineDatabase & { databasePath: string; closeAsync(): Promise<void> };
export type QaReceipt = {
  runId: string;
  phase: QaPhase;
  status: 'passed' | 'failed' | 'holding' | 'reloaded';
  runtimeId: string;
  databaseName: string;
  details?: Record<string, unknown>;
};
export type QaDependencies = {
  open: (name: string) => Promise<QaDatabase>;
  writeTick: (database: OfflineDatabase, input: SaveTickInput, tickUuid: string) => Promise<void>;
  addFavorite: (database: OfflineDatabase, input: FavoriteInput) => Promise<void>;
  favoriteKey: (input: FavoriteInput) => string;
  follow: (
    database: OfflineDatabase,
    userId: string,
    kind: 'user',
    identifier: string,
    follow: true,
  ) => Promise<unknown>;
  emit: (receipt: QaReceipt) => Promise<void>;
  runtimeId: string;
};

/** A filename can never escape the test namespace, even from an arbitrary deep link. */
export function parseQaRequest(params: Record<string, unknown>): QaRequest {
  if (typeof params.runId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(params.runId)) {
    throw new Error('runId must contain 1–64 letters, digits or hyphens');
  }
  if (!['contention', 'prepare-reload', 'verify-reload'].includes(String(params.phase))) {
    throw new Error('Unknown offline-write QA phase');
  }
  const rows = params.rows === undefined ? DEFAULT_IMPORT_ROWS : Number(params.rows);
  if (!Number.isSafeInteger(rows) || rows < 1_000 || rows > 500_000) {
    throw new Error('rows must be an integer between 1000 and 500000');
  }
  const receiptPort = params.receiptPort === undefined ? undefined : Number(params.receiptPort);
  if (receiptPort !== undefined && (!Number.isInteger(receiptPort) || receiptPort < 1024 || receiptPort > 65535)) {
    throw new Error('receiptPort must be an integer between 1024 and 65535');
  }
  return { runId: params.runId, phase: params.phase as QaPhase, rows, receiptPort };
}

export function qaDatabaseName(runId: string, suffix = 'reload'): string {
  // Validate again at the I/O boundary rather than trusting a caller's type assertion.
  parseQaRequest({ runId, phase: 'prepare-reload' });
  if (!['reload', 'fresh', 'partial', 'artifact', 'prolonged'].includes(suffix)) {
    throw new Error('Unknown QA database');
  }
  return `offline-write-qa-${runId}-${suffix}.db`;
}
