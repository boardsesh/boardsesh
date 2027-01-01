#!/usr/bin/env node
/**
 * Local test artifacts only; run with:
 * vp env exec --node 22.23.4 node scripts/pack-moonboard-import.mjs --output /absolute/artifacts
 * Workspace manifests and versions are never changed; nothing is published.
 */
import { spawnSync } from 'node:child_process';
import { cp, glob, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const NODE_VERSION = '22.23.4';
export const TEST_VERSION = '1.0.1-sync.1';
const ROOTS = ['@boardsesh/db', '@boardsesh/crypto'];
const RUNTIME_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const METADATA_FIELDS = [
  'name',
  'description',
  'license',
  'type',
  'main',
  'module',
  'types',
  'exports',
  'sideEffects',
  'peerDependenciesMeta',
  'engines',
];
const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.svg',
  '.wasm',
  '.css',
  '.png',
  '.webp',
]);

export async function discoverWorkspaces(root) {
  const config = parse(await readFile(path.join(root, 'pnpm-workspace.yaml'), 'utf8'));
  if (!Array.isArray(config.packages)) {
    throw new Error('Workspace package patterns are missing');
  }
  const workspaces = new Map();
  for (const pattern of config.packages) {
    if (typeof pattern !== 'string' || pattern.startsWith('!') || pattern.includes('..') || path.isAbsolute(pattern)) {
      throw new Error('Unsupported workspace package pattern');
    }
    for await (const filename of glob(`${pattern}/package.json`, { cwd: root })) {
      const directory = path.join(root, path.dirname(filename));
      const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
      if (!manifest.name || workspaces.has(manifest.name)) {
        throw new Error('Duplicate or missing workspace package name');
      }
      workspaces.set(manifest.name, { directory, manifest });
    }
  }
  return workspaces;
}

export function runtimeClosure(workspaces, roots = ROOTS) {
  const selected = new Set();
  const visit = (name) => {
    if (selected.has(name)) {
      return;
    }
    const entry = workspaces.get(name);
    if (!entry) {
      throw new Error(`Missing runtime workspace package: ${name}`);
    }
    selected.add(name);
    for (const field of RUNTIME_FIELDS) {
      for (const [dependency, version] of Object.entries(entry.manifest[field] ?? {})) {
        if (workspaces.has(dependency)) {
          visit(dependency);
        } else if (version.startsWith('workspace:') || dependency.startsWith('@boardsesh/')) {
          throw new Error(`Unresolved runtime workspace dependency: ${dependency}`);
        }
      }
    }
  };
  roots.forEach(visit);
  return [...selected].sort((left, right) => left.localeCompare(right));
}

export function stagedManifest(original, selected, version = TEST_VERSION) {
  const manifest = { private: true, version, files: ['src'] };
  for (const field of METADATA_FIELDS) {
    if (original[field] !== undefined) {
      manifest[field] = original[field];
    }
  }
  for (const field of RUNTIME_FIELDS) {
    if (!original[field]) {
      continue;
    }
    manifest[field] = {};
    for (const [name, reference] of Object.entries(original[field])) {
      if (selected.has(name)) {
        manifest[field][name] = version;
      } else if (/^(workspace:|file:|link:|portal:)/.test(reference)) {
        throw new Error(`Unresolved local dependency: ${name}`);
      } else {
        manifest[field][name] = reference;
      }
    }
  }
  return manifest;
}

function safeSource(relative) {
  return (
    relative
      .split(path.sep)
      .every(
        (part) => !part.startsWith('.') && !['node_modules', '__tests__', '__fixtures__', 'fixtures'].includes(part),
      ) &&
    !/\.(test|spec)\.[cm]?[jt]sx?$/.test(relative) &&
    SOURCE_EXTENSIONS.has(path.extname(relative))
  );
}

export async function stageSources(source, destination, prefix = 'src') {
  const directory = path.join(source, prefix);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error('Package source symlinks are not allowed');
    }
    if (entry.isDirectory()) {
      if (
        !entry.name.startsWith('.') &&
        !['node_modules', '__tests__', '__fixtures__', 'fixtures'].includes(entry.name)
      ) {
        await stageSources(source, destination, relative);
      }
    } else if (entry.isFile() && safeSource(relative)) {
      await mkdir(path.dirname(path.join(destination, relative)), { recursive: true });
      await cp(path.join(source, relative), path.join(destination, relative));
    }
  }
}

async function verifyExportTargets(manifest, directory) {
  const targets = [];
  const collect = (value) => {
    if (typeof value === 'string') {
      targets.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(collect);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(collect);
    }
  };
  for (const field of ['main', 'module', 'types', 'exports']) {
    collect(manifest[field]);
  }
  for (const target of targets) {
    const relative = target.replace(/^\.\//, '');
    if (!relative.startsWith('src/') || relative.includes('..') || relative.includes('*')) {
      throw new Error(`Unsupported package entry point: ${manifest.name}`);
    }
    if (!(await lstat(path.join(directory, relative))).isFile()) {
      throw new Error(`Missing staged entry point: ${manifest.name}`);
    }
  }
}

function execute(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_ignore_scripts: 'true' },
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed with exit ${result.status ?? 'unknown'}`);
  }
  return result.stdout;
}

export async function packMoonBoardImport({ root, output }) {
  if (process.versions.node !== NODE_VERSION) {
    throw new Error(`Run through vp env exec --node ${NODE_VERSION}`);
  }
  if (!path.isAbsolute(output)) {
    throw new Error('Artifact output must be an absolute path');
  }
  const rootManifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (rootManifest.packageManager !== 'pnpm@11.22.0' || rootManifest.devDependencies?.['vite-plus'] !== '1.12.0') {
    throw new Error('Expected pinned Vite+ 1.12.0 and pnpm 11.22.0 toolchain');
  }
  const workspaces = await discoverWorkspaces(root);
  const closure = runtimeClosure(workspaces);
  const selected = new Set(closure);
  const stage = await mkdtemp(path.join(tmpdir(), 'boardsesh-moonboard-pack-'));
  const artifactStage = path.join(stage, 'artifacts');
  await mkdir(artifactStage);
  const records = [];
  try {
    for (const name of closure) {
      const entry = workspaces.get(name);
      const destination = path.join(stage, name.replaceAll('/', '-').replace('@', ''));
      await mkdir(destination);
      const manifest = stagedManifest(entry.manifest, selected);
      await writeFile(path.join(destination, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
        mode: 0o600,
      });
      await stageSources(entry.directory, destination);
      await verifyExportTargets(manifest, destination);
      execute(
        'vp',
        [
          'env',
          'exec',
          '--node',
          NODE_VERSION,
          '--package-manager',
          rootManifest.packageManager,
          '--',
          'pnpm',
          'pack',
          '--pack-destination',
          artifactStage,
        ],
        destination,
      );
      const file = `${name.replace('@', '').replaceAll('/', '-')}-${TEST_VERSION}.tgz`;
      const entries = execute('tar', ['-tzf', path.join(artifactStage, file)], stage)
        .trim()
        .split('\n');
      if (
        entries.some(
          (item) =>
            item !== 'package/package.json' &&
            (!item.startsWith('package/src/') || !safeSource(item.slice('package/'.length))),
        )
      ) {
        throw new Error(`Unexpected file in package payload: ${name}`);
      }
      records.push({ name, version: TEST_VERSION, file });
      console.log(`Packed ${name}@${TEST_VERSION}`);
    }
    await mkdir(output, { recursive: true });
    for (const record of records) {
      await cp(path.join(artifactStage, record.file), path.join(output, record.file));
    }
    // The manifest is written last so consumers never observe a partial closure.
    await writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(records, null, 2)}\n`);
    return records;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outputFlag = process.argv.indexOf('--output');
  const output = outputFlag >= 0 ? process.argv[outputFlag + 1] : undefined;
  if (!output) {
    throw new Error('Usage: pack-moonboard-import.mjs --output /absolute/artifacts');
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  await packMoonBoardImport({ root, output });
}
