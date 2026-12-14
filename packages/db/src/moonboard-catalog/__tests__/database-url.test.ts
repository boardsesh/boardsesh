import assert from 'node:assert/strict';
import { test } from 'node:test';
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

void test('refuses anything postgres.js would fill from the PG* variables', () => {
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
  ]) {
    assert.throws(() => resolveExplicitDatabaseTarget(value), /databaseUrl/, String(value));
  }
});
