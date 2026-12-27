import { afterEach, describe, expect, it, vi } from 'vitest';

describe('whether this build can draw on a video', () => {
  afterEach(() => vi.resetModules());

  it.each([
    ['an app from before the exporter', false],
    ['a store build that has it', true],
  ])('%s', async (_what, can) => {
    vi.doMock('../../../../modules/video-cut/src', () => ({ isVideoEditAvailable: () => can }));
    expect((await import('../exporter')).canDrawOnVideo()).toBe(can);
  });
});
