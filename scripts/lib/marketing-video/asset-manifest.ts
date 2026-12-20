import { closeSync, existsSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { readProjectText, validateAssetName, validateAssets, type Project } from './project';

function readManifest(dir: string): Project['assets'] {
  return existsSync(join(dir, 'assets.json')) ? validateAssets(JSON.parse(readProjectText(dir, 'assets.json'))) : {};
}

async function acquireLock(path: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      return openSync(path, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
      await delay(20);
    }
  }
  throw new Error(`Another import holds ${path}. Verify it has stopped before removing a stale lock.`);
}

export async function addAssetReference(dir: string, name: string, upload: () => Promise<Project['assets']>) {
  validateAssetName(name);
  const original = readManifest(dir)[name];
  // Keep the network transfer outside the lock. Compare the alias again when
  // committing so concurrent imports can add other files or the same bytes.
  const incoming = (await upload())[name];
  if (!incoming) {
    throw new Error(`Import returned no asset for ${name}.`);
  }
  const manifest = join(dir, 'assets.json');
  const lock = manifest + '.lock';
  const descriptor = await acquireLock(lock);
  try {
    try {
      const assets = readManifest(dir);
      if (!isDeepStrictEqual(assets[name], original) && !isDeepStrictEqual(assets[name], incoming)) {
        throw new Error(`Asset ${name} changed during import. Review assets.json before replacing it.`);
      }
      assets[name] = incoming;
      writeFileSync(descriptor, JSON.stringify(assets, null, 2) + '\n');
    } finally {
      closeSync(descriptor);
    }
    renameSync(lock, manifest);
  } catch (error) {
    unlinkSync(lock);
    throw error;
  }
}
