import assert from 'node:assert/strict';
import { test } from 'node:test';
import postgres from 'postgres';
import { resolveExplicitDatabaseTarget } from '../database-url.js';

void test('accepts a URL that names its host and database, and pins the port', () => {
  const url = 'postgres://user:pw@db.example.com:6543/boardsesh?sslmode=require';
  assert.deepEqual(resolveExplicitDatabaseTarget(url), { databaseUrl: url, port: 6543 });
  // No port in the URL means 5432, never PGPORT.
  assert.deepEqual(resolveExplicitDatabaseTarget('postgresql://127.0.0.1/boardsesh'), {
    databaseUrl: 'postgresql://127.0.0.1/boardsesh',
    port: 5432,
  });
});

void test('refuses anything postgres.js would fill from the PG* variables or the query string', () => {
  for (const value of [
    undefined,
    null,
    42,
    '',
    '  ',
    'not a url',
    'mysql://h/db',
    'postgres://',
    'postgres://host',
    'postgres://host/',
    'postgresql:///boardsesh?host=/var/run/postgresql',
    'postgres://host/?dbname=boardsesh',
    'postgres://host/expected?database=other',
    'postgres://host/expected?database=',
    'postgres://host/expected?sslmode=require&port=6543',
  ]) {
    assert.throws(() => resolveExplicitDatabaseTarget(value), /databaseUrl/, String(value));
  }
});

// What the driver would connect to, built the way both entry points build it.
// postgres() does not connect until the first query, so this opens nothing.
void test('the driver targets the URL host, port and database despite conflicting PG* variables', async () => {
  const saved = { PGHOST: process.env.PGHOST, PGPORT: process.env.PGPORT, PGDATABASE: process.env.PGDATABASE };
  Object.assign(process.env, { PGHOST: 'ambient.invalid', PGPORT: '6543', PGDATABASE: 'ambient' });
  try {
    const { databaseUrl, port } = resolveExplicitDatabaseTarget(
      'postgres://u:p@db.example.com/expected?sslmode=require',
    );
    const client = postgres(databaseUrl, { port, max: 1 });
    try {
      assert.deepEqual(client.options.host, ['db.example.com']);
      assert.deepEqual(client.options.port, [5432]);
      assert.equal(client.options.database, 'expected');
      assert.equal('database' in client.options.connection, false);
    } finally {
      await client.end();
    }
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});
