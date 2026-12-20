import { expect, it, vi } from 'vite-plus/test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { AURORA_BOARDS } from '@boardsesh/shared-schema';
const { where } = vi.hoisted(() => ({ where: vi.fn().mockResolvedValue([]) }));
vi.mock('../db/client', () => ({
  db: {
    select: () => {
      const chain = { from: () => chain, leftJoin: () => chain, where };
      return chain;
    },
  },
}));
import { getAuroraCredentialStatuses } from '../services/aurora-credentials';
it('keeps MoonBoard migration accounts out of legacy Aurora status and sync controls', async () => {
  expect(await getAuroraCredentialStatuses('principal')).toEqual([]);
  expect(where).toHaveBeenCalledTimes(2);
  for (const [predicate] of where.mock.calls) {
    const query = new PgDialect().sqlToQuery(predicate);
    expect(query.sql).toContain('"board_type" in (');
    expect(query.params).toEqual(['principal', ...AURORA_BOARDS]);
    expect(query.params).not.toContain('moonboard');
  }
});
