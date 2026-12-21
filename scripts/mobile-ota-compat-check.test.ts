import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

import {
  CHECK_TITLE,
  STICKY_MARKER,
  checkTitle,
  confirmComparison,
  deriveCheckConclusion,
  enforcementNote,
  deriveOverall,
  deriveVerdict,
  main,
  parseArgs,
  parseRuntimeVersion,
  renderComment,
  renderSummary,
  type PlatformResult,
  type Verdict,
} from './mobile-ota-compat-check';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

function platformResult(
  overrides: Partial<PlatformResult> & Pick<PlatformResult, 'platform' | 'verdict'>,
): PlatformResult {
  return {
    prFingerprint: 'aaaaaaaaaaaa',
    baseFingerprint: 'aaaaaaaaaaaa',
    shippedTagExists: null,
    ...overrides,
  };
}

describe('deriveVerdict', () => {
  it('equal fingerprints → ota-compatible', () => {
    expect(deriveVerdict('abc12345', 'abc12345')).toBe('ota-compatible');
  });

  it('different fingerprints → native-change-required', () => {
    expect(deriveVerdict('abc12345', 'def67890')).toBe('native-change-required');
  });

  it('missing baseline → unknown', () => {
    expect(deriveVerdict('abc12345', null)).toBe('unknown');
  });

  it('missing PR fingerprint → unknown', () => {
    expect(deriveVerdict(null, 'abc12345')).toBe('unknown');
  });

  it('both missing → unknown', () => {
    expect(deriveVerdict(null, null)).toBe('unknown');
  });
});

describe('deriveOverall precedence (native > unknown > compatible)', () => {
  it('a native verdict on one platform wins even if the other is compatible', () => {
    const results = [
      platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
      platformResult({ platform: 'android', verdict: 'native-change-required' }),
    ];
    expect(deriveOverall(results)).toBe('native-change-required');
  });

  it('a native verdict is never masked by an unknown', () => {
    const results = [
      platformResult({ platform: 'ios', verdict: 'unknown' }),
      platformResult({ platform: 'android', verdict: 'native-change-required' }),
    ];
    expect(deriveOverall(results)).toBe('native-change-required');
  });

  it('a single unknown downgrades an otherwise-compatible headline', () => {
    const results = [
      platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
      platformResult({ platform: 'android', verdict: 'unknown' }),
    ];
    expect(deriveOverall(results)).toBe('unknown');
  });

  it('all compatible → ota-compatible', () => {
    const results = [
      platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
      platformResult({ platform: 'android', verdict: 'ota-compatible' }),
    ];
    expect(deriveOverall(results)).toBe('ota-compatible');
  });

  it('no platforms → unknown', () => {
    expect(deriveOverall([])).toBe('unknown');
  });
});

describe('renderComment', () => {
  const ctx = { sha: 'deadbeefcafef00d', branch: 'feat/x', baseBranch: 'main', allowNativeOnMain: false };

  it('carries the sticky marker, branch, and short SHA', () => {
    const comment = renderComment(
      {
        results: [
          platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
          platformResult({ platform: 'android', verdict: 'ota-compatible' }),
        ],
        overall: 'ota-compatible',
      },
      ctx,
    );
    expect(comment.startsWith(STICKY_MARKER)).toBe(true);
    expect(comment).toContain('feat/x');
    expect(comment).toContain('deadbee'); // 7-char short SHA
    expect(comment).toContain('No native fingerprint change');
  });

  it('shows pr → base hashes for a native change', () => {
    const comment = renderComment(
      {
        results: [
          platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
          platformResult({
            platform: 'android',
            verdict: 'native-change-required',
            prFingerprint: '1111111111aa',
            baseFingerprint: '2222222222bb',
          }),
        ],
        overall: 'native-change-required',
      },
      ctx,
    );
    expect(comment).toContain('Native change detected');
    expect(comment).toContain('temporarily stops the current store fleet');
    expect(comment).toContain('until users install the replacement binary');
    expect(comment).toContain('PR `1111111111aa` · main `2222222222bb`');
  });

  it('labels the unknown case "(no baseline)" rather than a bare em-dash pair', () => {
    const comment = renderComment(
      {
        results: [
          platformResult({ platform: 'ios', verdict: 'unknown', prFingerprint: 'abcdef123456', baseFingerprint: null }),
          platformResult({
            platform: 'android',
            verdict: 'unknown',
            prFingerprint: 'abcdef123456',
            baseFingerprint: null,
          }),
        ],
        overall: 'unknown',
      },
      ctx,
    );
    expect(comment).toContain('`abcdef123456` (no baseline)');
    expect(comment).toContain('OTA compatibility unknown');
  });

  it('states "already on a released build" only when shippedTagExists is true', () => {
    const comment = renderComment(
      {
        results: [
          platformResult({ platform: 'ios', verdict: 'ota-compatible', shippedTagExists: true }),
          platformResult({ platform: 'android', verdict: 'ota-compatible', shippedTagExists: false }),
        ],
        overall: 'ota-compatible',
      },
      ctx,
    );
    expect(comment).toContain('already on a released build');
    // Never makes a negative "not shipped" claim (ambiguous when the maps key is absent on Android).
    expect(comment.toLowerCase()).not.toContain('not shipped');
    expect(comment.toLowerCase()).not.toContain('no released build');
  });
});

describe('renderSummary', () => {
  it('includes a table row per platform', () => {
    const summary = renderSummary({
      results: [
        platformResult({ platform: 'ios', verdict: 'ota-compatible' }),
        platformResult({ platform: 'android', verdict: 'native-change-required', baseFingerprint: 'bbbbbbbbbbbb' }),
      ],
      overall: 'native-change-required',
    });
    expect(summary).toContain('## OTA compatibility');
    expect(summary).toContain('| iOS |');
    expect(summary).toContain('| Android |');
  });
});

describe('CHECK_TITLE covers every verdict', () => {
  it.each<Verdict>(['ota-compatible', 'native-change-required', 'unknown'])('has a title for %s', (verdict) => {
    expect(CHECK_TITLE[verdict]).toBeTruthy();
  });

  it('warns that the current fleet OTA pauses for native changes', () => {
    expect(CHECK_TITLE['native-change-required']).toContain('current fleet OTA pauses');
  });
});

describe('confirmComparison (retry/confirmation logic)', () => {
  // A resolver that yields a scripted sequence, repeating the last value once
  // exhausted, and counts how many times it was called.
  function sequence(values: readonly (string | null)[]): { resolve: () => string | null; calls: () => number } {
    let index = 0;
    return {
      resolve: () => values[Math.min(index++, values.length - 1)],
      calls: () => index,
    };
  }

  it('trusts an equal first read without retrying', () => {
    const pr = sequence(['abc', 'should-not-read']);
    const base = sequence(['abc', 'should-not-read']);
    expect(confirmComparison(pr.resolve, base.resolve)).toEqual({ prFingerprint: 'abc', baseFingerprint: 'abc' });
    expect(pr.calls()).toBe(1);
    expect(base.calls()).toBe(1);
  });

  it('recovers from a transient null on the first read by retrying', () => {
    const pr = sequence([null, 'abc']);
    const base = sequence(['abc']);
    expect(confirmComparison(pr.resolve, base.resolve)).toEqual({ prFingerprint: 'abc', baseFingerprint: 'abc' });
    expect(pr.calls()).toBe(2); // the retry actually happened
  });

  it('treats a real difference after a transient null as a native change', () => {
    const pr = sequence([null, 'abc', 'abc']);
    expect(confirmComparison(pr.resolve, () => 'xyz', 3)).toEqual({ prFingerprint: 'abc', baseFingerprint: 'xyz' });
  });

  it('falls through to a null result (→ unknown) when a side never resolves', () => {
    const base = sequence(['abc']);
    const result = confirmComparison(() => null, base.resolve, 3);
    expect(result.prFingerprint).toBeNull();
    expect(result.baseFingerprint).toBe('abc');
  });

  it('collapses a flake: a spurious difference that re-resolves to equal → equal', () => {
    const pr = sequence(['flake', 'abc', 'abc']);
    const base = sequence(['abc', 'abc', 'abc']);
    expect(confirmComparison(pr.resolve, base.resolve)).toEqual({ prFingerprint: 'abc', baseFingerprint: 'abc' });
  });

  it('confirms a stable native change and stops early on a repeated differing pair', () => {
    const pr = sequence(['aaa']);
    const base = sequence(['bbb']);
    expect(confirmComparison(pr.resolve, base.resolve)).toEqual({ prFingerprint: 'aaa', baseFingerprint: 'bbb' });
    // 1 initial read + 1 confirmation (which repeats the pair → break) = 2 each.
    expect(pr.calls()).toBe(2);
    expect(base.calls()).toBe(2);
  });

  it('exhausts retries when the differing pair never repeats nor agrees', () => {
    let prIndex = 0;
    let baseIndex = 0;
    const result = confirmComparison(
      () => `pr${prIndex++}`,
      () => `base${baseIndex++}`,
      3,
    );
    // 1 initial + 3 confirmations, all distinct → returns the last differing pair.
    expect(prIndex).toBe(4);
    expect(baseIndex).toBe(4);
    expect(result).toEqual({ prFingerprint: 'pr3', baseFingerprint: 'base3' });
  });

  it('confirms equality against a fixed (constant) baseline when the PR converges', () => {
    const pr = sequence(['flake', 'abc']);
    expect(confirmComparison(pr.resolve, () => 'abc')).toEqual({ prFingerprint: 'abc', baseFingerprint: 'abc' });
  });
});

describe('parseArgs', () => {
  it('skips a leading `--` (vp run <task> -- <args> forwards it as argv[0])', () => {
    const options = parseArgs(['--', '--write-env', '--base-dir', '/tmp/base'], '/repo');
    expect(options.writeEnvFiles).toBe(true);
    expect(options.baseMobileDir).toBe('/tmp/base/packages/mobile');
  });

  it('reads base fingerprints and the shipped-tags flag', () => {
    const options = parseArgs(
      ['--base-fingerprint-ios', 'abc12345', '--base-fingerprint-android', 'def67890', '--check-shipped-tags'],
      '/repo',
    );
    expect(options.baseFingerprints).toEqual({ ios: 'abc12345', android: 'def67890' });
    expect(options.checkShippedTags).toBe(true);
  });

  it('throws on an unknown argument', () => {
    expect(() => parseArgs(['--nope'], '/repo')).toThrow(/unknown argument/);
  });
});

describe('parseRuntimeVersion', () => {
  it('extracts a valid hex runtimeVersion from JSON', () => {
    expect(parseRuntimeVersion('{"runtimeVersion":"abc1234567"}')).toBe('abc1234567');
  });

  it('finds the JSON object amid surrounding log noise', () => {
    expect(parseRuntimeVersion('resolving…\n{"runtimeVersion":"deadbeef","fingerprintSources":[]}\n')).toBe('deadbeef');
  });

  it('rejects a non-hex / too-short runtimeVersion', () => {
    expect(parseRuntimeVersion('{"runtimeVersion":"1.0.0"}')).toBeNull();
    expect(parseRuntimeVersion('{"runtimeVersion":"abc"}')).toBeNull();
  });

  it('returns null for empty or unparseable output', () => {
    expect(parseRuntimeVersion('')).toBeNull();
    expect(parseRuntimeVersion('not json at all')).toBeNull();
  });
});

describe('native freeze on main', () => {
  const ctx = { nativeFreeze: true, allowNativeOnMain: true, baseBranch: 'main', sha: 'test', branch: 'feature' };

  it.each(['native-change-required', 'unknown'] as const)('blocks %s even with a legacy waiver', (overall) => {
    const input = { ...ctx, overall };
    expect(deriveCheckConclusion(input)).toBe('failure');
    expect(checkTitle(input)).toContain('Native freeze');
    const result = { overall, results: [platformResult({ platform: 'android', verdict: overall })] };
    expect(renderSummary(result, input)).toContain(checkTitle(input));
    const comment = renderComment(result, ctx);
    expect(comment).toContain(checkTitle(input));
    expect(comment).toContain('MOBILE_NATIVE_FREEZE');
    expect(comment).not.toContain('starts new TestFlight');
    expect(deriveCheckConclusion({ ...input, baseBranch: 'feature' })).toBe('neutral');
    expect(deriveCheckConclusion({ ...input, nativeFreeze: false })).toBe('neutral');
  });

  it('exercises the native Android Maps config on both trees without passing a key to iOS', () => {
    const resolve = vi.mocked(execFileSync);
    resolve.mockReturnValue(JSON.stringify({ runtimeVersion: 'a'.repeat(40) }));
    vi.stubEnv('MOBILE_NATIVE_FREEZE', 'true');
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'unexpected');
    vi.stubEnv('GITHUB_OUTPUT', undefined);
    vi.stubEnv('GITHUB_STEP_SUMMARY', undefined);
    try {
      expect(main(['--base-dir', 'baseline'])).toBe(0);
      expect(resolve).toHaveBeenCalledTimes(4);
      for (const [, args, options] of resolve.mock.calls) {
        const platform = Array.isArray(args) ? args.at(-1) : undefined;
        const key = typeof options === 'object' ? options.env?.GOOGLE_MAPS_API_KEY : undefined;
        expect(key).toBe(platform === 'android' ? 'comparison-only' : undefined);
      }
    } finally {
      vi.unstubAllEnvs();
      resolve.mockReset();
    }
  });

  it('allows compatible updates throughout the freeze', () => {
    expect(deriveCheckConclusion({ ...ctx, overall: 'ota-compatible' })).toBe('neutral');
    expect(checkTitle({ ...ctx, overall: 'ota-compatible' })).toBe(CHECK_TITLE['ota-compatible']);
  });
});

describe('deriveCheckConclusion (informational compatibility)', () => {
  it('allows a native change merging into main without a waiver', () => {
    expect(
      deriveCheckConclusion({ overall: 'native-change-required', baseBranch: 'main', allowNativeOnMain: false }),
    ).toBe('neutral');
  });

  it('stays informational with the legacy waiver label', () => {
    expect(
      deriveCheckConclusion({ overall: 'native-change-required', baseBranch: 'main', allowNativeOnMain: true }),
    ).toBe('neutral');
  });

  it('stays neutral for a native change merging into the release train', () => {
    expect(
      deriveCheckConclusion({
        overall: 'native-change-required',
        baseBranch: 'release/next',
        allowNativeOnMain: false,
      }),
    ).toBe('neutral');
  });

  it('never fails an unknown verdict — the resolver is ~5% flaky', () => {
    expect(deriveCheckConclusion({ overall: 'unknown', baseBranch: 'main', allowNativeOnMain: false })).toBe('neutral');
  });

  it('stays neutral for an OTA-compatible PR into main', () => {
    expect(deriveCheckConclusion({ overall: 'ota-compatible', baseBranch: 'main', allowNativeOnMain: false })).toBe(
      'neutral',
    );
  });

  it('uses the native-build title for main without a waiver', () => {
    const title = checkTitle({ overall: 'native-change-required', baseBranch: 'main', allowNativeOnMain: false });
    expect(title).toBe(CHECK_TITLE['native-change-required']);
    expect(title).not.toContain('retarget');
  });

  it('keeps the plain verdict title when nothing is blocked', () => {
    expect(
      checkTitle({ overall: 'native-change-required', baseBranch: 'release/next', allowNativeOnMain: false }),
    ).toBe(CHECK_TITLE['native-change-required']);
  });
});

describe('enforcementNote', () => {
  it('tells a main-targeting native PR that it starts builds on the open version', () => {
    const note = enforcementNote({ overall: 'native-change-required', baseBranch: 'main', allowNativeOnMain: false });
    expect(note).toContain('starts TestFlight and Play tester builds');
    expect(note).toContain('keep the open marketing version while it is unreleased');
    expect(note).toContain('open the next patch only after a store release');
    expect(note).not.toContain('automatically opens a patch version');
  });

  it('says nothing at all for an OTA-compatible PR', () => {
    expect(enforcementNote({ overall: 'ota-compatible', baseBranch: 'main', allowNativeOnMain: false })).toBeNull();
  });
});
