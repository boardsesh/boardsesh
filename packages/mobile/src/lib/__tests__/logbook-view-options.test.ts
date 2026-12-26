import { afterEach, expect, it } from 'vitest';
import {
  getLogbookViewOptions,
  resetLogbookViewOptionsForTests,
  setLogbookViewOption,
  type LogbookViewOptionKey,
} from '../logbook-view-options';

function phone(saved: Partial<Record<LogbookViewOptionKey, boolean>>) {
  const kept = new Map<string, boolean>(Object.entries(saved));
  resetLogbookViewOptionsForTests({
    getBoolean: (key) => kept.get(key),
    set: (key, value) => void kept.set(key, value as boolean),
    clearAll: () => kept.clear(),
  });
  return kept;
}

afterEach(() => resetLogbookViewOptionsForTests());

it('shows likes and comments until they turn it off, also for who saved other choices before there was such a row', () => {
  const kept = phone({ videos: false, tickTime: true });
  expect(getLogbookViewOptions()).toMatchObject({ videos: false, tickTime: true, social: true });
  setLogbookViewOption('social', false);
  expect([getLogbookViewOptions().social, kept.get('social')]).toEqual([false, false]);
});
