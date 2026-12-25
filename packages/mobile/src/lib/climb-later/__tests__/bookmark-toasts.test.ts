import { beforeEach, describe, expect, it } from 'vitest';
import { resetBookmarkToastsForTests, takeBookmarkToast } from '../bookmark-toasts';

function memoryStorage() {
  const values = new Map<string, number>();
  return {
    getNumber: (key: string) => values.get(key),
    set: (key: string, value: unknown) => void values.set(key, value as number),
  };
}

const take = (times: number) => Array.from({ length: times }, takeBookmarkToast);

describe('the toasts of the bookmark', () => {
  beforeEach(() => resetBookmarkToastsForTests(null));

  it('answer the first three saves on a phone, also across restarts', () => {
    const storage = memoryStorage();
    resetBookmarkToastsForTests(storage);
    expect(take(2)).toEqual([true, true]);
    resetBookmarkToastsForTests(storage);
    expect(take(3)).toEqual([true, false, false]);
  });

  it('still end when nothing can be stored', () => {
    expect(take(4)).toEqual([true, true, true, false]);
    resetBookmarkToastsForTests({
      getNumber: () => {
        throw new Error('broken');
      },
      set: () => {},
    });
    expect(() => take(1)).not.toThrow();
  });
});
