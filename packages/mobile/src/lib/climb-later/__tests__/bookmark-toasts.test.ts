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
/** Whether each of `times` saves got a toast, all of them kept. */
const save = (times: number) =>
  take(times).map((toast) => {
    toast?.count();
    return toast !== null;
  });

describe('the toasts of the bookmark', () => {
  beforeEach(() => resetBookmarkToastsForTests(null));

  it('answer the first three saves on a phone, also across restarts', () => {
    const storage = memoryStorage();
    resetBookmarkToastsForTests(storage);
    expect(save(2)).toEqual([true, true]);
    resetBookmarkToastsForTests(storage);
    expect(save(3)).toEqual([true, false, false]);
  });

  it('are three at most while none of the saves is safe yet', () => {
    expect(take(4).map((toast) => toast !== null)).toEqual([true, true, true, false]);
  });

  it('are not used up by a save that is lost, at once or after it was counted', () => {
    const storage = memoryStorage();
    resetBookmarkToastsForTests(storage);
    take(3).forEach((toast) => toast?.giveBack());
    const [late] = take(1);
    late?.count();
    expect(save(2)).toEqual([true, true]);
    late?.giveBack();
    // Both the request and the queue may report the same loss.
    late?.giveBack();
    late?.count();
    resetBookmarkToastsForTests(storage);
    expect(save(2)).toEqual([true, false]);
  });

  it('still end when nothing can be stored', () => {
    expect(save(4)).toEqual([true, true, true, false]);
    resetBookmarkToastsForTests({
      getNumber: () => {
        throw new Error('broken');
      },
      set: () => {
        throw new Error('full');
      },
    });
    expect(save(4)).toEqual([true, true, true, false]);
  });
});
