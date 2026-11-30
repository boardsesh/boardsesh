import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const { capture, executeFirstRow, log, reportError } = vi.hoisted(() => ({
  capture: vi.fn(),
  executeFirstRow: vi.fn(),
  log: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@boardsesh/db/client', () => ({ executeFirstRow }));
vi.mock('../../../db/client', () => ({ db: {} }));
vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: capture }));
vi.mock('../../../utils/logger', () => ({ logger: { info: log, error: reportError } }));

let reportPartnerFeedHealth: typeof import('../feed-health').reportPartnerFeedHealth;

describe('partner feed health diagnostics', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T00:00:00Z'));
    ({ reportPartnerFeedHealth } = await import('../feed-health'));
  });

  afterEach(() => {
    expect(capture).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('logs healthy aggregate pressure without creating analytics events', async () => {
    executeFirstRow.mockResolvedValue({ oldest_write_seconds: '5', horizon: '100', latest_change_txid: '108' });

    await reportPartnerFeedHealth();

    expect(log).toHaveBeenCalledExactlyOnceWith('[PartnerFeed] feed health', {
      oldest_write_seconds: 5,
      change_horizon_xid_distance: 8,
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('keeps the five-minute write threshold and fifteen-minute Sentry alert cooldown', async () => {
    executeFirstRow.mockResolvedValue({ oldest_write_seconds: 300, horizon: '100', latest_change_txid: '108' });
    await reportPartnerFeedHealth();
    expect(reportError).not.toHaveBeenCalled();

    executeFirstRow.mockResolvedValue({ oldest_write_seconds: 301, horizon: '100', latest_change_txid: '108' });
    await reportPartnerFeedHealth();
    expect(reportError).toHaveBeenCalledExactlyOnceWith('[PartnerFeed] Write transaction holds the feed horizon', {
      oldest_write_seconds: 301,
      change_horizon_xid_distance: 8,
      error: expect.any(Error),
    });

    vi.advanceTimersByTime(15 * 60_000 - 1);
    await reportPartnerFeedHealth();
    expect(reportError).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await reportPartnerFeedHealth();
    expect(reportError).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(4);
  });

  it('emits nothing when the health probe returns no row', async () => {
    executeFirstRow.mockResolvedValue(undefined);

    await reportPartnerFeedHealth();

    expect(log).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });
});
