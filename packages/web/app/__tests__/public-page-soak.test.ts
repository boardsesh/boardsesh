// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import { isFlightRequest, renderedRateFraction, withinRenderBudget } from '../../scripts/public-page-soak-traffic.mjs';

const driver = fileURLToPath(new URL('../../scripts/public-page-soak.mjs', import.meta.url));
const sampler = fileURLToPath(new URL('../../scripts/public-page-soak-sample.cjs', import.meta.url));
const corpus = Array.from({ length: 10_000 }, (_, index) => `/moonboard/mini-2020/full/all/40/view/climb-${index}`);

function checkArguments(paths: string[], args: string[] = [], ci = false) {
  const directory = mkdtempSync(join(tmpdir(), 'public-page-soak-'));
  try {
    const pathsFile = join(directory, 'paths.json');
    writeFileSync(pathsFile, JSON.stringify(paths));
    // Intentionally omit the database URL so even valid arguments stop before boot.
    return spawnSync(process.execPath, [driver, '--standalone-dir', directory, '--paths-file', pathsFile, ...args], {
      encoding: 'utf8',
      env: { NODE_ENV: 'test', CI: ci ? '1' : '' },
    }).stderr;
  } finally {
    rmSync(directory, { recursive: true });
  }
}

describe('public catalogue soak', () => {
  it.each([10_000, 10_002])('rotates every one of %i routes through HTML and Flight', (count) => {
    const flights = Array.from(
      { length: count },
      (_, position) => [0, 1, 2].filter((lap) => isFlightRequest(lap * count + position, count)).length,
    );
    expect(new Set(flights)).toEqual(new Set([1]));
  });

  it('measures successfully rendered traffic against the requested rate', () => {
    expect(renderedRateFraction({ 200: 600, 503: 400 }, 0, 1_000)).toBe(0.6);
    expect(renderedRateFraction({ 200: 920 }, 20, 1_000)).toBe(0.9);
    expect(renderedRateFraction({ 503: 1_000 }, 0, 1_000)).toBe(0);
  });

  it('detects peaks and timeouts even after draining every request', () => {
    const drained = { active: 0, admitted: 100, peakActive: 16, pressure: false, pressureRejected: 0, deadline: 0 };
    const initial = { guard: { ...drained, admitted: 0, peakActive: 0 } };
    expect(withinRenderBudget([initial, { guard: drained }], 100)).toBe(true);
    expect(withinRenderBudget([initial], 100)).toBe(false);
    expect(withinRenderBudget([{ guard: { ...drained, peakActive: 17 } }], 100)).toBe(false);
    expect(withinRenderBudget([{ guard: { ...drained, deadline: 1 } }], 100)).toBe(false);
    expect(withinRenderBudget([{ guard: { ...drained, pressureRejected: 1 } }], 100)).toBe(false);
    expect(withinRenderBudget([{}], 100)).toBe(false);
  });

  it('requires 10,000 distinct climbs even with RSC variants', () => {
    expect(checkArguments([...corpus.slice(1), `${corpus[1]}?_rsc=`])).toContain('10,000 distinct');
    expect(checkArguments(corpus)).toContain('Set DATABASE_URL');
  });

  it('prevents heap dumps during CI and acceptance runs', () => {
    const snapshot = ['--snapshot-dir', '.'];
    expect(checkArguments(corpus, snapshot)).toContain('only for short diagnostic runs');
    expect(checkArguments(corpus, [...snapshot, '--minutes', '3'], true)).toContain('outside CI');
    expect(checkArguments(corpus, [...snapshot, '--minutes', '3'])).toContain('Set DATABASE_URL');
  });

  it('only snapshots after collecting a drained sample', () => {
    // Run the preload in isolation so its global fetch override cannot escape.
    const result = spawnSync(
      process.execPath,
      [
        '-e',
        `
      const assert = require('node:assert/strict');
      let active = 1;
      const events = [];
      require('node:http')[Symbol.for('boardsesh.public-page-load-guard')] = { getStats: () => ({active}) };
      global.gc = () => events.push('gc');
      require('node:v8').writeHeapSnapshot = path => events.push(path);
      require(process.argv[1]);
      const sample = { type: 'public-page-soak-sample', forceGc: true };
      process.emit('message', sample);
      sample.snapshotPath = 'sample.heapsnapshot';
      assert.throws(() => process.emit('message', sample), /drained/);
      active = 0;
      process.emit('message', sample);
      assert.deepEqual(events, ['gc', 'gc', 'gc', 'sample.heapsnapshot']);
    `,
        sampler,
      ],
      { encoding: 'utf8', env: { NODE_ENV: 'test' } },
    );
    expect(result.status, result.stderr).toBe(0);
  });
});
