import type postgres from 'postgres';

export type MoonLogRow = {
  entryId: string;
  problemId: number;
  setup: number;
  angle: number;
  climbedAt: string;
  status: 'flash' | 'send' | 'attempt';
  /** Buckets without an explicit count use minimum estimates: >3 => 4, project/fail => 1. */
  attemptCount: number;
  difficulty: number | null;
  quality: number | null;
  comment: string;
  isBenchmark: boolean;
};

export type MoonBoardLogbookImportOptions = {
  dryRun?: boolean;
  /** Fence the explicit request and complete its job inside this same transaction. */
  beforeCommit?: (tx: postgres.TransactionSql) => Promise<void>;
};

export type MoonBoardLogbookImportResult = { count: number; inserted: number; claimed: number };
