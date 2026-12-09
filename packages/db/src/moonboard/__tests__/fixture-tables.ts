import { readFile } from 'node:fs/promises';
import type postgres from 'postgres';
import { is, SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';

// Synthetic schemas derived from the actual columns; exercise the real writer,
// shared mutation lock, transaction and statistics recomputation without mocks.

/** Loose copy of a wide table: every column, nullable, with the few defaults the writers rely on. */
export async function createLooseTable(sql: postgres.Sql, table: PgTable): Promise<void> {
  const config = getTableConfig(table);
  const columns = config.columns.map((column) => {
    const type =
      column.name === 'id'
        ? 'bigserial'
        : column.name === 'origin'
          ? 'tick_origin'
          : column.dataType === 'number'
            ? 'double precision'
            : column.dataType === 'boolean'
              ? 'boolean'
              : column.dataType === 'date' || column.getSQLType().startsWith('timestamp')
                ? 'timestamp'
                : column.dataType === 'json'
                  ? 'jsonb'
                  : 'text';
    const defaultValue = ['created_at', 'updated_at'].includes(column.name)
      ? ' DEFAULT now()'
      : column.name === 'origin'
        ? " DEFAULT 'native'"
        : column.name === 'attempt_count'
          ? ' DEFAULT 1'
          : '';
    return `"${column.name}" ${type}${defaultValue}`;
  });
  await sql.unsafe(`CREATE TABLE "${config.name}" (${columns.join(',')})`);
}

const dialect = new PgDialect();

function literal(value: unknown): string {
  if (is(value, SQL)) {
    return dialect.sqlToQuery(value).sql;
  }
  if (typeof value === 'string') {
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  throw new Error('Unsupported column default in fixture table');
}

/**
 * Exact copy of a narrow table: real column types, NOT NULL, defaults, primary
 * key and unique indexes, so conflict targets and constraints behave as in production.
 */
export async function createStrictTable(sql: postgres.Sql, table: PgTable): Promise<void> {
  const config = getTableConfig(table);
  const columns = config.columns.map((column) => {
    const notNull = column.notNull && !column.primary ? ' NOT NULL' : '';
    const primary = column.primary ? ' PRIMARY KEY' : '';
    const defaultValue = column.hasDefault && column.default !== undefined ? ` DEFAULT ${literal(column.default)}` : '';
    return `"${column.name}" ${column.getSQLType()}${primary}${notNull}${defaultValue}`;
  });
  for (const key of config.primaryKeys) {
    columns.push(`PRIMARY KEY (${key.columns.map((column) => `"${column.name}"`).join(',')})`);
  }
  for (const foreignKey of config.foreignKeys) {
    const reference = foreignKey.reference();
    const names = (list: { name: string }[]) => list.map((column) => `"${column.name}"`).join(',');
    columns.push(
      `FOREIGN KEY (${names(reference.columns)}) REFERENCES "${getTableConfig(reference.foreignTable).name}" ` +
        `(${names(reference.foreignColumns)}) ON DELETE ${foreignKey.onDelete ?? 'no action'}`,
    );
  }
  await sql.unsafe(`CREATE TABLE "${config.name}" (${columns.join(',')})`);
  for (const index of config.indexes) {
    if (!index.config.unique) {
      continue;
    }
    const indexColumns = index.config.columns.map((column) => `"${(column as { name: string }).name}"`);
    await sql.unsafe(`CREATE UNIQUE INDEX ON "${config.name}" (${indexColumns.join(',')})`);
  }
  for (const column of config.columns) {
    if (column.isUnique) {
      await sql.unsafe(`CREATE UNIQUE INDEX ON "${config.name}" ("${column.name}")`);
    }
  }
}

/**
 * Run a generated migration in the synthetic schema: its user FK, and every
 * `public.`-qualified name a hand-written migration uses, point at that schema.
 * Found by tag suffix, so a renumber never breaks a test.
 */
export async function applyGeneratedMigration(sql: postgres.Sql, schema: string, tagSuffix: string): Promise<void> {
  const journal = JSON.parse(
    await readFile(new URL('../../../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
  ) as {
    entries: { tag: string }[];
  };
  const tag = journal.entries.find((entry) => entry.tag.endsWith(tagSuffix))?.tag;
  if (!tag) {
    throw new Error(`No generated migration ends with ${tagSuffix}`);
  }
  const migration = await readFile(new URL(`../../../drizzle/${tag}.sql`, import.meta.url), 'utf8');
  await sql.unsafe(
    migration.replaceAll('"public"."users"', `"${schema}"."users"`).replace(/\bpublic\./g, `"${schema}".`),
  );
}
