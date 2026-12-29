import { afterEach, describe, expect, it, vi } from 'vitest';
import { onTeardown, setBackgrounded, shouldYield } from '@boardsesh/offline-sync';
import { holdDownloadsInBackground, releaseBackgroundHold } from '../background-hold';

afterEach(() => {
  releaseBackgroundHold();
  setBackgrounded(false);
});

describe('background hold', () => {
  it('keeps the held board running in the background and no other', () => {
    holdDownloadsInBackground(['kilter:1:10']);
    setBackgrounded(true);

    expect(shouldYield()).toBe(false);
    expect(shouldYield('kilter:1:10')).toBe(false);
    expect(shouldYield('tension:9:1')).toBe(true);
  });

  it('stops everything before release returns', () => {
    holdDownloadsInBackground(['kilter:1:10']);
    setBackgrounded(true);
    const stopped = vi.fn(() => shouldYield('kilter:1:10'));
    const unsubscribe = onTeardown(stopped);

    releaseBackgroundHold();
    unsubscribe();

    expect(stopped).toHaveBeenCalledOnce();
    expect(stopped).toHaveReturnedWith(true);
  });

  it('reads an empty list as no hold', () => {
    holdDownloadsInBackground([]);
    setBackgrounded(true);

    expect(shouldYield()).toBe(true);
  });
});
