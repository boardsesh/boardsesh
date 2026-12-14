/// <reference types="node" />

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vite-plus/test';

/** Exercise the same entry point used by pre-commit and the CI lint job. The
 * temporary fixture is inside maintained source scope, never an ignored dir. */
function checkSource(source: string) {
  const fixtureDirectory = mkdtempSync(join(process.cwd(), 'scripts/lint/ternary-proof-'));
  try {
    const filename = join(fixtureDirectory, 'example.ts');
    writeFileSync(filename, source);
    const result = spawnSync('vp', ['check', '--no-fmt', filename], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 20_000,
      killSignal: 'SIGKILL',
    });
    if (result.error) {
      throw result.error;
    }
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
}

describe('readable ternaries at the actual Vite+ lint entry point', { timeout: 30_000 }, () => {
  it('rejects nested alternatives even when parenthesized', () => {
    const result = checkSource(`
      export function choose(first: boolean, second: boolean) {
        return first ? 'first' : (second ? 'second' : 'last');
      }
    `);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('no-nested-ternary');
  });

  it('rejects the reviewed Quantum connection branch with four boolean gates', () => {
    const result = checkSource(`
      export function connect(
        quantumActions: { connect(): Promise<void> } | null,
        controlAvailable: boolean,
        pending: boolean,
        localConnected: boolean,
      ) {
        return quantumActions && controlAvailable && !pending && !localConnected
          ? quantumActions.connect()
          : false;
      }
    `);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('boardsesh(readable-ternary)');
  });

  it('counts mixed grouped gates and negation without a character-count heuristic', () => {
    const result = checkSource(`
      export function choose(first: boolean, second: boolean, third: boolean, fourth: boolean) {
        return !((first && second) || (third && fourth)) ? 'ready' : 'waiting';
      }
    `);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('boardsesh(readable-ternary)');
  });

  it('accepts short choices, three boolean gates and named predicates', () => {
    const result = checkSource(`
      export function choose(first: boolean, second: boolean, third: boolean) {
        const selected = first ? 'first' : 'last';
        const ready = first && (second || third) ? selected : 'waiting';
        const canConnect = first && second && third && ready.length > 0;
        return canConnect ? ready : selected;
      }
    `);
    expect(result.output).not.toContain('no-nested-ternary');
    expect(result.output).not.toContain('boardsesh(readable-ternary)');
    expect(result.status, result.output).toBe(0);
  });
});
