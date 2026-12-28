/// <reference types="node" />

import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const execute = promisify(execFile);
const moduleDirectory = fileURLToPath(new URL('../../packages/mobile/modules/attempt-storage/ios/', import.meta.url));

it.skipIf(process.platform !== 'darwin')(
  'distinguishes Vision interruptions from manual review',
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'boardsesh-ending-'));
    try {
      const executable = join(scratch, 'scanner-tests');
      const sources = [
        'AttemptFiles',
        'AttemptLanding',
        'AttemptEnding',
        'AttemptFall',
        'AttemptTrim',
        'HandRelease',
        'AttemptTurns',
        'AttemptChangeover',
        'ClimbActivity',
        'WideFinish',
        'LateReach',
        'FramedFinish',
        'SendRanker',
        'EndingScanner',
        'PoseCompute',
        'FinishMemory',
        'tests/AttemptFallTests',
        'tests/AttemptTrimTests',
        'tests/HandReleaseTests',
        'tests/AttemptTurnsTests',
        'tests/ClimbActivityTests',
        'tests/LongRecordingTests',
        'tests/OpeningTrimTests',
        'tests/WideFinishTests',
        'tests/LateReachTests',
        'tests/FramedFinishTests',
        'tests/IsolatedReplayTests',
        'tests/PoseComputeTests',
        'tests/EndingScannerTests',
      ];
      await execute(
        'vp',
        [
          'exec',
          'swiftc',
          '-swift-version',
          '5',
          '-module-cache-path',
          join(scratch, 'cache'),
          ...sources.map((name) => join(moduleDirectory, name + '.swift')),
          '-o',
          executable,
        ],
        { timeout: 120_000 },
      );
      const { stdout } = await execute('vp', ['exec', executable], { timeout: 20_000 });
      expect(stdout.trim()).toBe('Ending scanner response checks passed.');
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
  150_000,
);
