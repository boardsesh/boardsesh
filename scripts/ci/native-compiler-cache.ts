/// <reference types="node" />

// Carry compiler entries between successful signing jobs without trusting a
// shared Actions cache. Never restore projects, build products or signing data.
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

import { findStore } from './metro-cache-select.ts';

const WORKFLOWS = { ios: 'ios-testflight-rn.yml', android: 'android-apk-rn.yml' };
type Platform = keyof typeof WORKFLOWS;
const MAX_DOWNLOAD = 3 * 1024 ** 3;
const MAX_STORE = 8 * 1024 ** 3;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function checkStore(directory: string): number {
  let bytes = 0;
  if (!lstatSync(directory).isDirectory()) {
    throw new Error('Expected a compiler cache directory');
  }
  const pending = [directory];
  while (pending.length) {
    const parent = pending.pop()!;
    for (const name of readdirSync(parent)) {
      const path = join(parent, name);
      const entry = lstatSync(path);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      if (!entry.isFile() || entry.nlink !== 1) {
        throw new Error('Unexpected compiler cache entry');
      }
      bytes += entry.size;
      if (bytes > MAX_STORE) {
        throw new Error('Compiler cache exceeds disk budget');
      }
    }
  }
  return bytes;
}

// Compiler caches can include source bytes. Derive a separate encryption key
// per producer run and toolchain from the dedicated Production compiler secret.
// A snapshot copied from another platform or run cannot be opened.
function cacheKey(secret: string, name: string, run: string) {
  return Buffer.from(hkdfSync('sha256', secret, 'boardsesh-native-compiler-v1', name + '/' + run, 32));
}

export async function sealCache(store: string, output: string, secret: string, name: string, run: string) {
  if (!secret || !checkStore(store)) {
    throw new Error('Missing cache key or empty store');
  }
  const packed = output + '.tar.zst';
  try {
    execFileSync('tar', ['--zstd', '-cf', packed, '-C', store, '.'], {
      env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
    });
    if (statSync(packed).size > MAX_DOWNLOAD - 4096) {
      throw new Error('Compressed compiler cache exceeds transfer budget');
    }
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', cacheKey(secret, name, run), iv);
    writeFileSync(output, iv, { flag: 'wx' });
    await pipeline(createReadStream(packed), cipher, createWriteStream(output, { flags: 'a' }));
    appendFileSync(output, cipher.getAuthTag());
  } finally {
    rmSync(packed, { force: true });
  }
}

export async function restoreCache(input: string, store: string, secret: string, name: string, run: string) {
  const size = statSync(input).size;
  if (!secret || size <= IV_LENGTH + TAG_LENGTH || size > MAX_DOWNLOAD) {
    throw new Error('Missing cache key or invalid archive size');
  }
  const iv = Buffer.alloc(IV_LENGTH);
  const tag = Buffer.alloc(TAG_LENGTH);
  const file = await open(input, 'r');
  try {
    await file.read(iv, 0, iv.length, 0);
    await file.read(tag, 0, tag.length, size - tag.length);
  } finally {
    await file.close();
  }

  const stage = mkdtempSync(store + '-restore-');
  const packed = join(stage, 'cache.tar.zst');
  const unpacked = join(stage, 'entries');
  try {
    const decipher = createDecipheriv('aes-256-gcm', cacheKey(secret, name, run), iv);
    decipher.setAuthTag(tag);
    // Authentication finishes at EOF. Never pipe unverified bytes into tar.
    await pipeline(
      createReadStream(input, { start: iv.length, end: size - tag.length - 1 }),
      decipher,
      createWriteStream(packed),
    );
    mkdirSync(unpacked);
    execFileSync('tar', ['--zstd', '-xf', packed, '-C', unpacked], { env: { PATH: process.env.PATH } });
    if (!checkStore(unpacked)) {
      throw new Error('Empty compiler cache');
    }
    renameSync(unpacked, store);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function lookupCompilerCache(platform: Platform, name: string, env: NodeJS.ProcessEnv) {
  const workflowFile = WORKFLOWS[platform];
  return findStore(env, name, MAX_DOWNLOAD, [
    { workflowFile, path: '.github/workflows/' + workflowFile, branch: 'main' },
  ]);
}

function required(key: string): string {
  const setting = process.env[key];
  if (!setting) {
    throw new Error('Missing ' + key);
  }
  return setting;
}

function compilerVersion(platform: Platform) {
  if (platform === 'ios') {
    return execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' });
  }
  const versions = readFileSync('packages/mobile/node_modules/react-native/gradle/libs.versions.toml', 'utf8');
  const ndk = versions.match(/^ndkVersion = "(.*?)"/m)?.[1];
  if (!ndk) {
    throw new Error('Missing React Native NDK version');
  }
  return ndk + '/' + execFileSync(required('CMAKE_CXX_COMPILER_LAUNCHER'), ['--version'], { encoding: 'utf8' });
}

async function lookup(platform: Platform) {
  const version = compilerVersion(platform);
  const toolchain = createHash('sha256').update(version).digest('hex').slice(0, 16);
  const name = ['native-compiler-v1', platform, process.arch, toolchain].join('-');
  const output = required('GITHUB_OUTPUT');
  appendFileSync(output, 'name=' + name + '\n');
  const chosen = await lookupCompilerCache(platform, name, process.env);
  if (!chosen) {
    console.log('No matching compiler cache. Starting cold.');
    return;
  }

  appendFileSync(output, 'artifact_id=' + chosen.artifact.id + '\nrun_id=' + chosen.run.id + '\n');
  console.log('Found compiler cache in run ' + chosen.run.id);
}

async function main() {
  const [, , mode, platform] = process.argv;
  if (platform !== 'ios' && platform !== 'android') {
    throw new Error('Expected ios or android');
  }
  if (mode === 'lookup') {
    return lookup(platform);
  }
  const secret = required('COMPILER_CACHE_SECRET');
  const name = required('COMPILER_CACHE_NAME');
  const root = required('RUNNER_TEMP');
  const store = join(root, 'native-compiler');
  if (mode === 'restore') {
    await restoreCache(
      join(root, 'compiler-download', 'cache.bin'),
      store,
      secret,
      name,
      required('COMPILER_CACHE_RUN'),
    );
    appendFileSync(required('GITHUB_OUTPUT'), 'restored=true\n');
  } else if (mode === 'save') {
    await sealCache(store, join(root, 'cache.bin'), secret, name, required('GITHUB_RUN_ID'));
    appendFileSync(required('GITHUB_OUTPUT'), 'sealed=true\n');
  } else {
    throw new Error('Expected restore or save');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.log('::warning::Compiler cache unavailable. Continuing without reuse.');
    process.exitCode = 1;
  });
}
