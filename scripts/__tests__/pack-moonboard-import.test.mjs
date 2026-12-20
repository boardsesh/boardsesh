import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runtimeClosure, stagedManifest, stageSources, TEST_VERSION } from '../pack-moonboard-import.mjs';

void test('runtime closure includes optional and peer workspaces, handles cycles, and excludes dev-only packages', () => {
  const workspaces = new Map([
    [
      'root',
      {
        manifest: {
          dependencies: { dependency: 'workspace:*' },
          optionalDependencies: { optional: 'workspace:*' },
          peerDependencies: { peer: 'workspace:*' },
          devDependencies: { development: 'workspace:*' },
        },
      },
    ],
    ['dependency', { manifest: { dependencies: { root: 'workspace:*' } } }],
    ['optional', { manifest: {} }],
    ['peer', { manifest: {} }],
    ['development', { manifest: {} }],
  ]);
  assert.deepEqual(runtimeClosure(workspaces, ['root']), ['dependency', 'optional', 'peer', 'root']);
  workspaces.get('peer').manifest.dependencies = { '@boardsesh/missing': 'workspace:*' };
  assert.throws(() => runtimeClosure(workspaces, ['root']), /Unresolved runtime workspace dependency/);
});

void test('staging rewrites only the copied manifest and excludes lifecycle hooks, dev dependencies and registry configuration', () => {
  const original = {
    name: '@boardsesh/example',
    version: '1.0.0',
    main: 'src/index.ts',
    scripts: { prepack: 'unsafe', prepare: 'unsafe' },
    devDependencies: { tool: '*' },
    publishConfig: { registry: 'https://registry.example.invalid' },
    config: { token: 'synthetic' },
    dependencies: { '@boardsesh/dependency': 'workspace:*', external: '^1.2.3' },
    peerDependencies: { '@boardsesh/peer': 'workspace:*' },
  };
  const staged = stagedManifest(original, new Set(['@boardsesh/dependency', '@boardsesh/peer']));
  assert.equal(staged.version, TEST_VERSION);
  assert.equal(staged.private, true);
  assert.equal(staged.dependencies['@boardsesh/dependency'], TEST_VERSION);
  assert.equal(staged.peerDependencies['@boardsesh/peer'], TEST_VERSION);
  assert.equal(staged.dependencies.external, '^1.2.3');
  for (const field of ['scripts', 'devDependencies', 'publishConfig', 'config']) {
    assert.equal(field in staged, false);
  }
  assert.equal(original.version, '1.0.0');
  assert.equal(original.dependencies['@boardsesh/dependency'], 'workspace:*');
  assert.throws(
    () => stagedManifest({ dependencies: { missing: 'file:../private' } }, new Set()),
    /Unresolved local dependency/,
  );
});

void test('source staging excludes secrets, npmrc, tests and fixtures and rejects symlinks', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'boardsesh-pack-test-'));
  const source = path.join(directory, 'source');
  const destination = path.join(directory, 'staged');
  try {
    await mkdir(path.join(source, 'src', '__tests__'), { recursive: true });
    await mkdir(path.join(source, 'src', 'fixtures'));
    for (const filename of [
      'index.ts',
      '.npmrc',
      '.env',
      'identity.key',
      'unit.test.ts',
      '__tests__/example.ts',
      'fixtures/private.json',
    ]) {
      await writeFile(path.join(source, 'src', filename), 'synthetic');
    }
    await stageSources(source, destination);
    assert.deepEqual(await readdir(path.join(destination, 'src')), ['index.ts']);
    assert.equal(await readFile(path.join(destination, 'src/index.ts'), 'utf8'), 'synthetic');
    await symlink(path.join(source, 'src/index.ts'), path.join(source, 'src/escape.ts'));
    await assert.rejects(stageSources(source, destination), /symlinks are not allowed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
