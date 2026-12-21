import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES, checkPatchesApplied, createNodeEnv } from '../mobile-patches-check';

const rule = RULES.find((candidate) => candidate.file === 'Libraries/Blob/RCTFileReaderModule.mm')!;
const env = createNodeEnv(resolve(import.meta.dirname, '../../packages/mobile/package.json'), {
  [rule.patchedKey]: `patches/${rule.patchedKey}.patch`,
});
const installed = env.readInstalledFile(rule.package, rule.file);

function checkReader(source: string) {
  return checkPatchesApplied([rule], { ...env, readInstalledFile: () => source }).errors;
}

describe('React Native iOS file reads during a restart', () => {
  it('guards both installed file reads before dispatching to the blob queue', () => {
    expect(checkReader(installed)).toEqual([]);
  });

  it.each(['readAsText', 'readAsDataURL'])('rejects %s bypassing the queue check', (method) => {
    const start = installed.indexOf(`- (void)${method}:`);
    expect(start).toBeGreaterThan(0);
    const unsafe =
      installed.slice(0, start) +
      installed
        .slice(start)
        .replace('RCTDispatchBlobRead(blobManager, reject, ^{', 'dispatch_async(blobManager.methodQueue, ^{');
    expect(unsafe).not.toEqual(installed);
    expect(checkReader(unsafe)).not.toEqual([]);
  });

  it.each(['if (queue == nil)', 'reject(RCTErrorUnspecified,', 'return;', 'dispatch_async(queue, read);'])(
    'rejects losing %s from the shared guard',
    (fragment) => {
      const unsafe = installed.replace(fragment, '');
      expect(unsafe).not.toEqual(installed);
      expect(checkReader(unsafe)).not.toEqual([]);
    },
  );
});
