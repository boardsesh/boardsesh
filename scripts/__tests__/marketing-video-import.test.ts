import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addAssetReference } from '../lib/marketing-video/asset-manifest';
import type { Project } from '../lib/marketing-video/project';

const scratch = resolve('.boardsesh/marketing-videos/tests');
const clip = { sha256: '1'.repeat(64), ext: 'mov' } as const;
const soundtrack = { sha256: '2'.repeat(64), ext: 'wav' } as const;
let dir: string;
let manifest: string;
let lock: string;

beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  dir = mkdtempSync(join(scratch, 'import-'));
  manifest = join(dir, 'assets.json');
  lock = manifest + '.lock';
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function pendingUpload(name: string) {
  let finish!: (assets: Project['assets']) => void;
  const upload = new Promise<Project['assets']>((resolveUpload) => {
    finish = resolveUpload;
  });
  const saved = addAssetReference(dir, name, () => upload);
  return { finish, saved };
}

describe('concurrent marketing asset imports', () => {
  it('preserves both names when a large upload finishes last', async () => {
    const first = pendingUpload('clip');
    const second = pendingUpload('soundtrack');
    expect(existsSync(lock)).toBe(false);
    second.finish({ soundtrack });
    await second.saved;
    first.finish({ clip });
    await first.saved;
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({ clip, soundtrack });
    expect(existsSync(lock)).toBe(false);
  });

  it('waits for another writer to finish before reading the latest manifest', async () => {
    writeFileSync(lock, 'held');
    const pending = addAssetReference(dir, 'clip', async () => ({ clip }));
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 10));
    expect(readFileSync(lock, 'utf8')).toBe('held');
    writeFileSync(manifest, JSON.stringify({ soundtrack }));
    unlinkSync(lock);
    await pending;
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({ clip, soundtrack });
  });

  it('rejects conflicting writes to an alias but allows a later explicit replacement', async () => {
    const delayed = pendingUpload('intro');
    await addAssetReference(dir, 'intro', async () => ({ intro: clip }));
    delayed.finish({ intro: soundtrack });
    await expect(delayed.saved).rejects.toThrow('changed during import');
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({ intro: clip });
    expect(existsSync(lock)).toBe(false);
    await addAssetReference(dir, 'intro', async () => ({ intro: soundtrack }));
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({ intro: soundtrack });
  });

  it('keeps the current manifest intact and releases the lock after a read error', async () => {
    const delayed = pendingUpload('clip');
    writeFileSync(manifest, 'incomplete');
    delayed.finish({ clip });
    await expect(delayed.saved).rejects.toThrow();
    expect(readFileSync(manifest, 'utf8')).toBe('incomplete');
    expect(existsSync(lock)).toBe(false);
  });
});
