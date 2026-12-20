import { describe, expect, it, vi } from 'vitest';
import { COUNT_UP_MS, countUpValue } from '../use-count-up';

vi.mock('../LogbookArrivalView', () => ({ LogbookArrivalView: () => null }));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({}));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({}));
vi.mock('../../../providers/auth-provider', () => ({}));
vi.mock('../../../providers/feature-flags-provider', () => ({}));
vi.mock('../../../hooks/use-grade-format', () => ({}));
vi.mock('../../../hooks/use-reduce-motion', () => ({}));
vi.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }));

const { arrivalStatus } = await import('../LogbookArrivalScreen');

const ready = {
  flagResolved: true,
  enabled: true,
  boardKnown: true,
  isPending: false,
  isError: false,
  hasArrival: true,
};

describe('arrivalStatus', () => {
  it('plays the replay once the arrival is read', () => {
    expect(arrivalStatus(ready)).toBe('ready');
  });

  it('waits for the flags before deciding anything', () => {
    expect(arrivalStatus({ ...ready, flagResolved: false, enabled: false })).toBe('loading');
  });

  it('shows the empty frame with the flag off, signed out, or an unknown brand', () => {
    expect(arrivalStatus({ ...ready, enabled: false })).toBe('empty');
    expect(arrivalStatus({ ...ready, boardKnown: false })).toBe('empty');
  });

  it('loads, then fails or comes back empty', () => {
    expect(arrivalStatus({ ...ready, isPending: true, hasArrival: false })).toBe('loading');
    expect(arrivalStatus({ ...ready, isError: true, hasArrival: false })).toBe('error');
    expect(arrivalStatus({ ...ready, hasArrival: false })).toBe('empty');
  });
});

describe('countUpValue', () => {
  it('starts at 0 and lands exactly on the target', () => {
    expect(countUpValue(238, 0)).toBe(0);
    expect(countUpValue(238, COUNT_UP_MS)).toBe(238);
    expect(countUpValue(238, COUNT_UP_MS * 2)).toBe(238);
  });

  it('eases out: past halfway by a third of the time', () => {
    const third = countUpValue(300, COUNT_UP_MS / 3);
    expect(third).toBeGreaterThan(150);
    expect(third).toBeLessThan(300);
  });

  it('never runs backwards', () => {
    let previous = 0;
    for (let elapsed = 0; elapsed <= COUNT_UP_MS; elapsed += 50) {
      const value = countUpValue(238, elapsed);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('shows the value at once with no duration', () => {
    expect(countUpValue(12, 0, 0)).toBe(12);
  });
});
