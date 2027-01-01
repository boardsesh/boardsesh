import { describe, expect, it } from 'vitest';
import { answersOf, canToggle, toggled, type AnswerScope } from '../answer-scope';

const IDS = ['A', 'B'];
const scope = (
  before: Record<string, string>,
  given: string | null = null,
  out: string[] = [],
): AnswerScope<string> => ({
  before: new Map(Object.entries(before)),
  given: given === null ? null : { answer: given },
  out: new Set(out),
});
const isSame = (one: string, other: string) => one === other;
const said = (given: AnswerScope<string>) => [...answersOf(given, isSame, () => 'open').values()];

describe('which send gets which answer', () => {
  it('gives the ticked ones what was tapped, and the others what they had', () =>
    expect(said(scope({ A: 'x', B: 'y' }, 'z', ['B']))).toEqual(['z', 'y']));

  it('takes the answer of the row from one that is left out of it', () =>
    expect(said(scope({ A: 'x', B: 'x' }, null, ['B']))).toEqual(['x', 'open']));

  it('gives that back once the others get another one', () =>
    expect(said(scope({ A: 'x', B: 'x' }, 'z', ['B']))).toEqual(['z', 'x']));

  it('changes nothing while all of them are ticked and nothing was tapped', () =>
    expect(said(scope({ A: 'x', B: 'y' }))).toEqual(['x', 'y']));
});

describe('the ticks', () => {
  it('go off and on again', () => {
    const off = toggled(scope({ A: 'x', B: 'x' }), 'B', IDS);
    expect([...off.out]).toEqual(['B']);
    expect(toggled(off, 'B', IDS).out.size).toBe(0);
  });

  it('never leave nobody', () => {
    const last = scope({ A: 'x', B: 'x' }, null, ['B']);
    expect([canToggle(last, 'A', IDS), canToggle(last, 'B', IDS)]).toEqual([false, true]);
    expect(toggled(last, 'A', IDS)).toBe(last);
  });
});
