// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { phone, press, settled } from './sorting-harness';
import { phoneLibrary, read, show, startSorting } from './sorting-review';

const linked = read('one', { bytes: 1, link: 'here', version: 'first' });

beforeEach(() => {
  startSorting();
  phoneLibrary.uri.mockReturnValue(null);
});
afterEach(cleanup);

describe('sorting: a video in iCloud is only fetched when they ask', () => {
  it('asks again after they left the page, however they said yes before', async () => {
    const { asked } = phoneLibrary;
    const shows = await show([linked]);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(asked[1].network).toBe(true);
    await shows({ focused: false });
    expect(asked[1].release).toHaveBeenCalled();
    await shows({ focused: true });
    expect(asked).toHaveLength(3);
    expect(asked[2].network).toBe(false);
  });

  it('does nothing with a yes to mobile data that comes after they left the page', async () => {
    const { asked } = phoneLibrary;
    phone.network = { type: 'cellular', details: null };
    let say: (answer: boolean) => void = () => {};
    phone.answers = [new Promise<boolean>((resolve) => (say = resolve))];
    const shows = await show([linked]);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(phone.asked).toHaveLength(1);
    await shows({ focused: false });
    await act(async () => say(true));
    await settled();
    await shows({ focused: true });
    expect(asked.map(({ network }) => network)).toEqual([false, false]);
  });
});
