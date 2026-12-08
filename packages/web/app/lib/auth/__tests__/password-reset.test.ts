import { describe, it, expect } from 'vite-plus/test';
import { consistentDelay } from '../password-reset';

describe('consistentDelay', () => {
  it('waits the remaining time up to the minimum', async () => {
    const start = Date.now();
    await consistentDelay(start, 60);
    // setTimeout never fires early, so the delay is always >= the requested 60ms;
    // assert a generous lower bound so a coarse-resolution clock can't flake it.
    expect(Date.now() - start).toBeGreaterThanOrEqual(45);
  });

  it('returns immediately when the minimum has already elapsed', async () => {
    const start = Date.now() - 1000;
    const before = Date.now();
    await consistentDelay(start, 50);
    expect(Date.now() - before).toBeLessThan(40);
  });
});
