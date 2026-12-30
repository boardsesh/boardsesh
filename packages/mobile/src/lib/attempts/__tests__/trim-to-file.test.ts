import { describe, expect, it } from 'vitest';
import type { Reading } from '../ending-scan-readings';
import type { ReviewClip } from '../review';
import { trimmedLength, trimToFile, withoutTrim, withTrim } from '../trim-to-file';

const clip = { durationMs: 20_000, sourceRevision: 1 };
const byFinish = { startMs: 4000, endMs: 15_000 };
const opening = { startMs: 3000, endMs: 20_000 };
const hint = (priority: string, over = {}) =>
  ({ priority, trim: byFinish, loop: [9, 14], ...over }) as unknown as Reading['hint'];
const reading = (over: Partial<Reading> = {}): Reading => ({
  sourceRevision: 1,
  listedMs: 20_000,
  state: 'checked',
  awaitingRead: false,
  bystander: false,
  ...over,
});

describe('the cut that a video gets when it is filed', () => {
  it('goes by the finish where the check saw a likely send, whatever they say it is', () => {
    const said = reading({ hint: hint('possible'), opening });
    for (const outcome of [null, 'send', 'try'] as const) {
      expect(trimToFile(clip, said, outcome)).toMatchObject({ startMs: 4000, endMs: 15_000 });
    }
  });

  it('never cuts the end of a send whose finish the check did not see', () => {
    const said = reading({ hint: hint('replay'), opening });
    // Nobody said yet which it is, so it is held to the same.
    expect([trimToFile(clip, said, 'send'), trimToFile(clip, said, null)]).toEqual([opening, opening]);
    expect(trimToFile(clip, said, 'try')).toMatchObject({ startMs: 4000, endMs: 15_000 });
    expect(trimToFile(clip, reading({ hint: hint('check') }), 'send')).toBeUndefined();
  });

  it('keeps the whole finish that the check saw, also past the suggested cut', () => {
    const said = reading({ hint: hint('possible', { loop: [3.5, 16.2] }) });
    expect(trimToFile(clip, said, 'send')).toEqual({ startMs: 3500, endMs: 16_200 });
  });

  it.each([
    ['somebody else was in the picture', { bystander: true }],
    ['they said no to it', { isTrimUsed: false }],
    ['it was edited in Photos since', { sourceRevision: 2 }],
    ['its length is another one', { listedMs: 21_000 }],
    ['it saves next to nothing', { hint: undefined, opening: { startMs: 500, endMs: 20_000 } }],
  ])('is none when %s', (_, over) => {
    expect(trimToFile(clip, reading({ hint: hint('possible'), ...over }), 'send')).toBeUndefined();
  });

  it('is none for several tries in one video, and without a reading', () => {
    expect(trimToFile(clip, reading({ hint: hint('possible') }), 'send', true)).toBeUndefined();
    expect(trimToFile(clip, undefined, 'send')).toBeUndefined();
  });
});

describe('a save with a cut', () => {
  const save = { project: null, outcome: 'try' } as never;
  it('has Photos checked for a linked video, and is the plain save without it', () => {
    const linked = { link: 'here', sourceRevision: 7 } as ReviewClip;
    const cut = withTrim(save, linked, byFinish);
    expect(cut).toMatchObject({ trim: byFinish, trimRevision: 7 });
    expect(withoutTrim(cut)).toEqual(save);
    expect(withTrim(save, { sourceRevision: 7 } as ReviewClip, byFinish)).not.toHaveProperty('trimRevision');
    expect(withTrim(save, linked, undefined)).toBe(save);
  });

  it('knows how long the part is, and nothing for a whole video', () => {
    expect(trimmedLength({ startMs: 0, endMs: 20_000, durationMs: 20_000 })).toBeNull();
    expect(trimmedLength({ startMs: 4000, endMs: 15_000, durationMs: 20_000 })).toBe(11_000);
  });
});
