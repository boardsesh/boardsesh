/// <reference types="node" />

import assert from 'node:assert/strict';
import test from 'node:test';
import { assertStartupSeedTarget } from './seed-public-page-startup.js';

const LOCAL_DATABASE = 'postgresql://postgres:fixture-password@127.0.0.1:5433/main';

void test('requires the exact local fixture opt-in even for loopback URLs', () => {
  for (const optIn of [undefined, '', 'true', '01']) {
    assert.throws(() => assertStartupSeedTarget(LOCAL_DATABASE, optIn), /PUBLIC_PAGE_STARTUP_SEED=1/);
  }
});

void test('accepts explicit loopback PostgreSQL URLs only after opt-in', () => {
  assert.equal(assertStartupSeedTarget(LOCAL_DATABASE, '1'), LOCAL_DATABASE);
  for (const hostname of ['localhost', '[::1]']) {
    const localUrl = `postgres://postgres@${hostname}:5432/main`;
    assert.equal(assertStartupSeedTarget(localUrl, '1'), localUrl);
  }
});

void test('rejects missing, malformed and non-loopback targets without echoing secrets', () => {
  for (const databaseUrl of [
    undefined,
    '',
    'invalid-fixture-password',
    'postgres://postgres:fixture-password@db.example/main',
    'postgres://postgres:fixture-password@192.168.1.10/main',
    'https://127.0.0.1/main',
  ]) {
    assert.throws(
      () => assertStartupSeedTarget(databaseUrl, '1'),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(!error.message.includes('fixture-password'));
        return true;
      },
    );
  }
});

void test('rejects URL host overrides and unspecified databases', () => {
  for (const suffix of ['?host=db.example', '?sslmode=require', '#db.example']) {
    assert.throws(() => assertStartupSeedTarget(LOCAL_DATABASE + suffix, '1'), /without query overrides/);
  }
  assert.throws(() => assertStartupSeedTarget('postgres://postgres@127.0.0.1', '1'), /without query overrides/);
});
