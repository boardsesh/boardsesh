import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireExplicitDatabaseUrl } from '../database-url.js';

void test('accepts a URL that names its host and database', () => {
  const url = 'postgres://user:pw@db.example.com:5432/boardsesh?sslmode=require';
  assert.equal(requireExplicitDatabaseUrl(url), url);
  const socket = 'postgresql:///boardsesh?host=/var/run/postgresql';
  assert.equal(requireExplicitDatabaseUrl(socket), socket);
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
  ]) {
    assert.throws(() => requireExplicitDatabaseUrl(value), /databaseUrl/, String(value));
  }
});
