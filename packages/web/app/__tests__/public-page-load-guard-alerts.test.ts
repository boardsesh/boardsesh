// @vitest-environment node
import http from 'node:http';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as Sentry from '@sentry/nextjs';
import { installCataloguePressureAlerts } from '../lib/observability/catalogue-pressure.server';

vi.mock('@sentry/nextjs', () => ({ captureMessage: vi.fn(), logger: { info: vi.fn() } }));

const installed = Symbol.for('boardsesh.public-page-load-guard');
const { createPublicPageLoadGuard } = createRequire(import.meta.url)('../../scripts/public-page-load-guard.cjs') as {
  createPublicPageLoadGuard: (options: {
    readHeap: () => { used: number; limit: number };
    now: () => number;
    reportIntervalMs: number;
    log: () => void;
    collect: () => Promise<void>;
  }) => { report: () => void; close: () => void };
};

function fixture() {
  let now = 0;
  let used = 70;
  const guard = createPublicPageLoadGuard({
    readHeap: () => ({ used, limit: 100 }),
    now: () => now,
    reportIntervalMs: 0,
    log: vi.fn(),
    collect: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(http, installed, { configurable: true, value: guard });
  installCataloguePressureAlerts();
  return (elapsed: number, heapUsed: number) => {
    now += elapsed;
    used = heapUsed;
    guard.report();
  };
}

afterEach(() => {
  const guard = Reflect.get(http, installed) as { close: () => void } | undefined;
  guard?.close();
  Reflect.deleteProperty(http, installed);
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('catalogue heap pressure telemetry', () => {
  it('allows a dev server without the preload', () => {
    expect(installCataloguePressureAlerts).not.toThrow();
  });

  it('reports only continuous pressure, logs recovery and rearms for the next episode', async () => {
    const report = fixture();
    report(0, 71);
    report(299_999, 65);
    report(1, 60);
    report(1, 70);
    report(299_999, 65);
    await Promise.resolve();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    expect(Sentry.logger.info).not.toHaveBeenCalled();
    report(1, 65);
    expect(Sentry.captureMessage).toHaveBeenCalledWith(expect.any(String), {
      level: 'error',
      tags: { component: 'public-page-load-guard' },
      extra: {
        heapUsedBytes: 65,
        heapLimitBytes: 100,
        pressureMs: 300_000,
        pressureRejected: 0,
        collectionRequests: 1,
        collectionErrors: 0,
      },
    });
    installCataloguePressureAlerts();
    report(600_000, 61);
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
    report(1, 60);
    report(1, 69);
    expect(Sentry.logger.info).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.objectContaining({ pressureMs: 900_001, heapUsedBytes: 60 }),
    );
    report(1, 70);
    report(300_000, 69);
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(2);
  });

  it('isolates a failing Sentry transport from the guard', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(Sentry.captureMessage).mockImplementationOnce(() => {
      throw new Error('transport failed');
    });
    const report = fixture();
    report(0, 70);
    report(300_000, 70);
    report(30_000, 70);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
    report(30_000, 60);
    expect(Sentry.logger.info).toHaveBeenCalledTimes(1);
  });
});
