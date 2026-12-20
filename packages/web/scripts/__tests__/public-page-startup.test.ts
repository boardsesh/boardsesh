// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import {
  assertStartupTrial,
  initialScriptUrls,
  median,
  STARTUP_PROFILE,
  summarizeScripts,
  trialSchedule,
} from '../measure-public-page-startup';

describe('public startup measurement protocol', () => {
  it('runs the real CLI under the package module format and rejects remote targets', () => {
    const execution = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('../measure-public-page-startup.ts', import.meta.url)),
        'https://example.invalid',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:8080',
        'baseline',
        'candidate',
        '/tmp/public-startup-rejected-target',
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    expect(execution.error).toBeUndefined();
    expect(execution.status).toBe(1);
    expect(execution.stderr).toContain('Startup measurement requires loopback origins');
    expect(execution.stderr).not.toContain('Transform failed');
  });
  const completeTrial = {
    errors: [] as string[],
    pendingScriptUrls: [] as string[],
    readyState: 'complete',
    documentCompleteMs: 4000,
    metrics: { lcpMs: 1200, lcpElement: '<h1>Crux</h1>', cls: 0, longTasks: [] },
    decodedJavaScriptBytes: 200_000,
    initialDecodedJavaScriptBytes: 150_000,
    heading: 'Crux',
    expectedHeading: 'Crux',
  };

  it('accepts a complete control trial', () => {
    expect(() => assertStartupTrial(completeTrial)).not.toThrow();
  });

  it('rejects a caught import failure even when the document loaded', () => {
    expect(() => assertStartupTrial({ ...completeTrial, errors: ['Script returned HTTP 404: /runtime.js'] })).toThrow(
      'Browser errors',
    );
  });

  it('rejects pending dynamic scripts that Resource Timing would omit', () => {
    expect(() => assertStartupTrial({ ...completeTrial, pendingScriptUrls: ['/runtime.js'] })).toThrow(
      'Script requests remain in flight',
    );
  });

  it('rejects missing load, LCP and byte measurements instead of accepting false savings', () => {
    expect(() => assertStartupTrial({ ...completeTrial, documentCompleteMs: 0 })).toThrow('did not finish loading');
    expect(() => assertStartupTrial({ ...completeTrial, metrics: undefined })).toThrow('Missing LCP');
    expect(() => assertStartupTrial({ ...completeTrial, decodedJavaScriptBytes: 0 })).toThrow(
      'JavaScript measurements',
    );
    expect(() => assertStartupTrial({ ...completeTrial, initialDecodedJavaScriptBytes: 0 })).toThrow(
      'JavaScript measurements',
    );
    expect(() => assertStartupTrial({ ...completeTrial, decodedJavaScriptBytes: Infinity })).toThrow(
      'JavaScript measurements',
    );
    expect(() => assertStartupTrial({ ...completeTrial, heading: 'Something went wrong' })).toThrow(
      'server-rendered H1',
    );
  });

  it('counts encoded bodies separately from transferred headers and decoded source', () => {
    const resources = [
      {
        url: 'http://127.0.0.1/a.js',
        startTime: 10,
        duration: 30,
        encodedBodySize: 40,
        decodedBodySize: 100,
        transferSize: 340,
      },
      {
        url: 'http://127.0.0.1/b.js',
        startTime: 20,
        duration: 50,
        encodedBodySize: 60,
        decodedBodySize: 300,
        transferSize: 360,
      },
    ];
    expect(summarizeScripts(resources)).toEqual({
      encodedJavaScriptBytes: 100,
      decodedJavaScriptBytes: 400,
      transferredJavaScriptBytes: 700,
    });
    expect(summarizeScripts([]).decodedJavaScriptBytes).toBe(0);
  });

  it('identifies only actual initial script sources, excluding deferred attributes and image tags', () => {
    expect(
      initialScriptUrls(
        `
      <script src="/_next/static/chunks/a.js?a=1&amp;b=2" async></script>
      <script nonce="nonce" src='https://cdn.example.test/b.js'></script>
      <script data-src="/deferred.js">window.fixture = true;</script>
      <img src="/image.js">
    `,
        'http://127.0.0.1:3000',
      ),
    ).toEqual(['http://127.0.0.1:3000/_next/static/chunks/a.js?a=1&b=2', 'https://cdn.example.test/b.js']);
  });

  it('pairs five cold trials per revision in each repeated batch and alternates order', () => {
    const schedule = trialSchedule();
    expect(schedule).toHaveLength(20);
    expect(STARTUP_PROFILE.observationMs).toBe(15_000);
    for (const batch of [1, 2]) {
      for (const revision of ['baseline', 'candidate']) {
        expect(schedule.filter((entry) => entry.batch === batch && entry.revision === revision)).toHaveLength(5);
      }
    }
    expect(schedule.slice(0, 4).map((entry) => entry.revision)).toEqual([
      'baseline',
      'candidate',
      'candidate',
      'baseline',
    ]);
    expect(schedule[10].revision).toBe('candidate');
  });

  it('uses a finite median without changing the original trial order', () => {
    const measurements = [10, 1, 4, 5];
    expect(median(measurements)).toBe(4.5);
    expect(measurements).toEqual([10, 1, 4, 5]);
    expect(median([1, 1000, 3])).toBe(3);
    expect(() => median([])).toThrow('finite measurements');
    expect(() => median([1, NaN])).toThrow('finite measurements');
  });
});
