import { sql, type SQL } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/postgres-js';
import { ACCOUNT_EMAIL_EVIDENCE_LIMITS, AccountEmailEvidenceError, type ReferencingColumn } from './evidence';

export type EvidenceTransaction = Parameters<Parameters<ReturnType<typeof drizzle>['transaction']>[0]>[0];

/** A code constant as an SQL string literal. Refuses anything that could need escaping. */
export function constantLiteral(value: string): SQL {
  if (!/^[A-Za-z0-9_.":-]+$/.test(value)) {
    throw new Error('Unsafe evidence SQL constant.');
  }
  return sql.raw(`'${value}'`);
}

/** Tables read by name. A missing one means the schema is not the one this report understands. */
const NAMED_TABLES = [
  'public.users',
  'public.user_credentials',
  'public.accounts',
  'public.user_profiles',
  'public.mobile_refresh_tokens',
  'public."verificationTokens"',
  'public.auth_email_verification_tokens',
  'public.auth_password_recovery_tokens',
  'public.community_roles',
  'public.gyms',
  'public.gym_members',
  'public.user_activity_days',
  'public.boardsesh_ticks',
] as const;
const NAMED_TABLE_ARRAY = sql`ARRAY[${sql.join(NAMED_TABLES.map(constantLiteral), sql`, `)}]::text[]`;

/** Read through the active snapshot so column discovery and row counts agree. */
export async function readEvidenceCatalog(transaction: EvidenceTransaction): Promise<ReferencingColumn[]> {
  const limits = ACCOUNT_EMAIL_EVIDENCE_LIMITS;
  const [presence] = await transaction.execute<{ missing: number }>(sql`SELECT
          pg_catalog.count(*) FILTER (WHERE pg_catalog.to_regclass(required.name) IS NULL)::integer AS missing
          FROM pg_catalog.unnest(${NAMED_TABLE_ARRAY}) AS required(name)`);
  if (presence?.missing !== 0) {
    throw new AccountEmailEvidenceError('CATALOG_MISMATCH');
  }

  // Every foreign key to users(id), read from the live catalog so a new
  // table counts without a code change. Partition clones are skipped;
  // counting the partitioned parent already covers them.
  const [unsupported] = await transaction.execute<{
    total: number;
  }>(sql`SELECT pg_catalog.count(*)::integer AS total
          FROM pg_catalog.pg_constraint AS constraint_row
          WHERE constraint_row.contype = 'f'
            AND constraint_row.confrelid = 'public.users'::pg_catalog.regclass
            AND constraint_row.conparentid = 0
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.unnest(constraint_row.confkey) AS referenced(attnum)
              JOIN pg_catalog.pg_attribute AS referenced_column
                ON referenced_column.attrelid = constraint_row.confrelid AND referenced_column.attnum = referenced.attnum
              WHERE referenced_column.attname = 'id')`);
  if (unsupported?.total !== 0) {
    throw new AccountEmailEvidenceError('CATALOG_MISMATCH');
  }
  const catalogRows = await transaction.execute<{
    schema: string;
    table: string;
    column: string;
    indexed: boolean;
  }>(sql`SELECT namespace.nspname AS "schema", relation.relname AS "table", referencing_column.attname AS "column",
            EXISTS (SELECT 1 FROM pg_catalog.pg_index AS index_row
              WHERE index_row.indrelid = relation.oid AND index_row.indkey[0] = referencing_column.attnum
                AND index_row.indisvalid) AS indexed
          FROM pg_catalog.pg_constraint AS constraint_row
          JOIN pg_catalog.pg_class AS relation ON relation.oid = constraint_row.conrelid
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
          CROSS JOIN LATERAL ROWS FROM (pg_catalog.unnest(constraint_row.conkey), pg_catalog.unnest(constraint_row.confkey))
            AS pair(attnum, referenced_attnum)
          JOIN pg_catalog.pg_attribute AS referencing_column
            ON referencing_column.attrelid = constraint_row.conrelid AND referencing_column.attnum = pair.attnum
          JOIN pg_catalog.pg_attribute AS referenced_column
            ON referenced_column.attrelid = constraint_row.confrelid AND referenced_column.attnum = pair.referenced_attnum
          WHERE constraint_row.contype = 'f'
            AND constraint_row.confrelid = 'public.users'::pg_catalog.regclass
            AND constraint_row.conparentid = 0
            AND referenced_column.attname = 'id'
          GROUP BY relation.oid, referencing_column.attnum, namespace.nspname, relation.relname, referencing_column.attname
          ORDER BY 1, 2, 3
          LIMIT ${limits.maxReferencingColumns + 1}`);
  if (catalogRows.length === 0 || catalogRows.length > limits.maxReferencingColumns) {
    throw new AccountEmailEvidenceError('CATALOG_MISMATCH');
  }
  return catalogRows.map((row) => ({
    schema: row.schema,
    table: row.table,
    column: row.column,
    indexed: row.indexed === true,
  }));
}
