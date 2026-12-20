// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const { getActiveSpan, startSpan } = vi.hoisted(() => ({
  getActiveSpan: vi.fn(),
  startSpan: vi.fn((_options: unknown, callback: () => unknown) => callback()),
}));
vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({ getActiveSpan, startSpan }));

import { withClimbStage, type ClimbPerformanceStage } from '../climb-performance';
import { WEB_IGNORED_SPANS } from '../sentry-tracing';

describe('bounded public climb timings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getActiveSpan.mockReturnValue(undefined);
  });

  it('does not start tracing outside an existing request', () => {
    const read = vi.fn(() => 'climb');
    expect(withClimbStage('climb.read', read)).toBe('climb');
    expect(read).toHaveBeenCalledTimes(1);
    expect(startSpan).not.toHaveBeenCalled();
  });

  it('does not add spans to an unsampled request', () => {
    getActiveSpan.mockReturnValue({ isRecording: () => false });
    expect(withClimbStage('climb.read', () => null)).toBeNull();
    expect(startSpan).not.toHaveBeenCalled();
  });

  it.each<ClimbPerformanceStage>([
    'climb.read',
    'climb.db',
    'climb.angles.read',
    'climb.angles.db',
    'climb.related',
    'climb.page.prepare',
  ])('keeps %s a fixed-name child without identifiers', (stage) => {
    getActiveSpan.mockReturnValue({ isRecording: () => true });
    const result = Promise.resolve({ loaded: true });
    expect(withClimbStage(stage, () => result)).toBe(result);
    expect(startSpan).toHaveBeenCalledExactlyOnceWith(
      { name: stage, op: 'function', onlyIfParent: true },
      expect.any(Function),
    );
    // New diagnostic spans must survive the current framework-noise filters.
    for (const pattern of WEB_IGNORED_SPANS) {
      if (pattern instanceof RegExp) {
        expect(pattern.test(stage)).toBe(false);
      } else if (typeof pattern === 'string') {
        expect(stage.includes(pattern)).toBe(false);
      } else if (pattern.name instanceof RegExp && (!pattern.op || pattern.op === 'function')) {
        expect(pattern.name.test(stage)).toBe(false);
      }
    }
  });

  it('preserves synchronous throws and asynchronous rejection identity', async () => {
    getActiveSpan.mockReturnValue({ isRecording: () => true });
    const failure = new Error('read unavailable');
    expect(() =>
      withClimbStage('climb.db', () => {
        throw failure;
      }),
    ).toThrow(failure);
    await expect(withClimbStage('climb.related', () => Promise.reject(failure))).rejects.toBe(failure);
  });
});
