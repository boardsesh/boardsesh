import { describe, expect, it } from 'vitest';
import { parseWorkerLogin } from '@boardsesh/db/job-queue-schema';

describe('worker login entries', () => {
  it('maps a role-prefixed entry to that role and keeps bare logins ledger-only', () => {
    expect(parseWorkerLogin('batch=boardsesh_worker_batch')).toEqual({
      login: 'boardsesh_worker_batch',
      role: 'batch',
    });
    expect(parseWorkerLogin('boardsesh_worker_batch')).toEqual({ login: 'boardsesh_worker_batch' });
    expect(() => parseWorkerLogin('warehouse=boardsesh_worker_batch')).toThrow('Invalid worker role');
    expect(() => parseWorkerLogin('batch=robert"; DROP')).toThrow('Invalid job queue role');
  });
});
