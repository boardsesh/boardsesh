import { describe, expect, it } from 'vitest';
import type { ReviewMatch } from '../match-clips';
import type { ReviewClip } from '../review';
import {
  acceptedReadings,
  groupReadings,
  nextReviewClip,
  openingTrim,
  readClips,
  reconcileEndings,
  reviewEnding,
  tappedOutcome,
  type Ending,
} from '../review-groups';
import { bringInto } from '../review-session';
import type { OutcomeSuggestion } from '../suggest-outcome';

const minute = 60_000;
const noon = new Date(2026, 3, 1, 12).getTime();
const project = {
  boardName: 'kilter',
  climbUuid: 'tall',
  climbName: 'Tall Order',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: 'session',
  tickUuid: 'tick' as string | null,
};
const film = (id: string, at: number | null, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: 1,
  filmedMs: at === null ? null : noon + at * minute,
  durationMs: 20_000,
  width: 100,
  height: 100,
  bytes: 500,
  project: null,
  outcome: null,
  ...patch,
});
const match = (tickAt: number | null, changes = {}): ReviewMatch => {
  const suggested = { project: { ...project, ...changes }, wallAt: tickAt === null ? noon : null, tickAt };
  return { suggested, candidates: [suggested] };
};
const says = (outcome: 'try' | 'send'): OutcomeSuggestion => ({ outcome, source: 'log' });
const pile = (clips: ReviewClip[], matches = new Map<string, ReviewMatch>()) =>
  groupReadings(readClips(clips, matches, new Map()), matches, () => noon).map((group) =>
    group.clips.map(({ clip }) => clip.id).join(''),
  );

describe('what one save takes', () => {
  it('keeps a sparse high pause manual without inventing a score, trim or answer', () => {
    const pause = { anchorMs: 15000, matchReview: 0 } as const;
    const inside = { setupStartMs: 2000, setupDurationMs: 30_000 };
    const manual = { priority: 'check', needsConfirmation: true } as const;
    const hint = reviewEnding(pause, 30_000);
    expect(hint).toEqual({ ...manual, loop: [11.5, 16.5] });
    expect(reviewEnding({ anchorMs: 15000 }, 30_000)?.priority).toBe('replay');
    expect(reviewEnding({ ...pause, matchReview: 1 }, 30_000)).toEqual(manual);
    expect(reviewEnding({ ...pause, rank: Number.NaN }, 30_000)).toEqual(manual);
    expect(openingTrim({ ...pause, ...inside }, 30_000)).toEqual({ startMs: 2000, endMs: 30_000 });
    expect(openingTrim({ ...inside, matchReview: 0 }, 30_000)).toBeUndefined();
    expect(openingTrim({ ...pause, ...inside, matchReview: 1 }, 30_000)).toBeUndefined();
    if (!hint) {
      throw new Error('Expected a pause');
    }
    const clips = [film('high', 0), film('low', 1)];
    const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
    const logged = new Map(clips.map(({ id }) => [id, says('try')]));
    const checked = reconcileEndings(clips, logged, {
      hints: new Map([['high', hint]]),
      visited: new Set(['high', 'low']),
    });
    expect([...acceptedReadings(readClips(clips, matches, checked.defaults)).keys()]).toEqual(['low']);
    expect(checked.hints.get('high')).toEqual(hint);
  });

  it.each([0, 1] as const)(
    'keeps an unexpected hand match out of Save, bar a logged send, with support %s',
    (matchReview) => {
      const clips = ['send', 'try', 'unknown', 'chosen'].map((id) =>
        film(id, 0, { outcome: id === 'chosen' ? 'try' : null }),
      );
      const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
      const outcomes = new Map([
        ['send', says('send')],
        ['try', says('try')],
      ]);
      const raw = { rank: 0.2, anchorMs: 9000, matchReview, trimStartMs: 1000, trimEndMs: 13000 };
      const hint = reviewEnding(raw, 20_000);
      if (!hint) {
        throw new Error('Expected a review hint');
      }
      const checked = reconcileEndings(clips, outcomes, {
        hints: new Map(clips.map(({ id }) => [id, hint])),
        visited: new Set(clips.map(({ id }) => id)),
      });
      for (const [id, ending] of checked.hints) {
        expect(ending).toEqual({
          priority: matchReview && id !== 'try' ? 'possible' : 'check',
          loop: [5.5, 10.5],
          needsConfirmation: true,
          trim: { startMs: 1000, endMs: 13000 },
        });
      }
      expect([...checked.defaults.keys()]).toEqual(['send']);
      expect([...acceptedReadings(readClips(clips, matches, checked.defaults)).keys()]).toEqual(['send', 'chosen']);
    },
  );

  it('preserves a valid opening cut and asks for a tap even when the second view fails', () => {
    const reading = { rank: 0.18, anchorMs: 15000, matchReview: 1 } as const;
    const opening = { ...reading, setupStartMs: 2000, setupDurationMs: 30_000 };
    expect(openingTrim(opening, 30_000)).toEqual({ startMs: 2000, endMs: 30_000 });
    expect(reviewEnding(opening, 30_000)?.priority).toBe('possible');
    const manual = { priority: 'check', needsConfirmation: true };
    expect(reviewEnding({ ...reading, matchReview: 0, unavailable: 1 }, 30_000)).toEqual({
      ...manual,
      loop: [11.5, 16.5],
    });
    for (const invalid of [
      { ...reading, rank: 0.5 },
      { ...reading, rank: undefined },
      { ...reading, anchorMs: undefined },
      { ...reading, anchorMs: 30000 },
      { ...reading, matchReview: 2 as 1 },
      { ...reading, mirrorSupport: 1 as const },
      { ...reading, trimReleaseMs: 8000 },
      { ...opening, trimStartMs: 2000 },
    ]) {
      expect(reviewEnding(invalid, 30_000)).toEqual(manual);
      expect(openingTrim(invalid, 30_000)).toBeUndefined();
    }
  });

  it('only moves a framing hint up when there is no logged result', () => {
    const clips = ['open', 'attempt', 'send'].map((id) => film(id, 0, { project }));
    const reading = { anchorMs: 9000, rank: 0.64, framedSupport: 1 as const };
    const hint = reviewEnding({ ...reading, trimStartMs: 2000, trimEndMs: 12000 }, 20000)!;
    const logs = new Map([
      ['attempt', says('try')],
      ['send', says('send')],
    ]);
    const { hints, defaults } = reconcileEndings(clips, logs, {
      visited: new Set(clips.map(({ id }) => id)),
      hints: new Map(clips.map(({ id }) => [id, hint])),
    });
    const rows = readClips(clips, new Map(), defaults, hints);
    expect(rows.map(({ hint, outcome }) => [hint, outcome])).toEqual([
      ['send', null],
      ['check', null],
      ['check', 'send'],
    ]);
    for (const { id } of clips) {
      expect(hints.get(id)).toMatchObject({ loop: [5.5, 10.5], trim: { startMs: 2000, endMs: 12000 } });
    }
    expect([...acceptedReadings(rows).keys()]).toEqual(['send']);
    for (const invalid of [
      { ...reading, rank: 0.8 },
      { ...reading, rank: 0.49 },
      { ...reading, rank: NaN },
      { ...reading, anchorMs: 20000 },
      { ...reading, anchorMs: undefined },
      { ...reading, trimStartMs: 0 },
      { ...reading, mirrorSupport: 1 as const },
      { ...reading, unavailable: 1 as const },
    ]) {
      expect(reviewEnding(invalid, 20000)).toEqual({ priority: 'check', needsConfirmation: true });
    }
  });

  it('keeps a framing replay if the cut extends beyond the Photos listing', () => {
    const hint = reviewEnding(
      { anchorMs: 18_500, rank: 0.64, framedSupport: 1, trimStartMs: 2000, trimEndMs: 20_030 },
      20_000,
      20_030,
    );
    expect(hint).toMatchObject({
      priority: 'possible',
      loop: [15, 20],
      needsConfirmation: true,
      checkLoggedSend: true,
    });
    expect(hint?.trim).toBeUndefined();
  });

  it('keeps an uncertain finish out of Save even when the log suggests an attempt', () => {
    const clips = ['low', 'borderline', 'uncertain', 'high', 'waiting'].map((id) => film(id, 0));
    const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
    const outcomes = new Map(clips.map(({ id }) => [id, says('try')]));
    const hints = new Map<string, Ending>();
    for (const [id, rank] of Object.entries({ low: 0.299, borderline: 0.3, uncertain: 0.5, high: 0.8 })) {
      const hint = reviewEnding({ anchorMs: 8000, rank }, 20_000);
      if (hint) {
        hints.set(id, hint);
      }
    }
    const checked = reconcileEndings(clips, outcomes, { hints, visited: new Set(hints.keys()) });
    const readings = readClips(clips, matches, checked.defaults);
    expect([...acceptedReadings(readings).keys()]).toEqual(['low', 'waiting']);
    expect(nextReviewClip(readings, 'low', new Set(), checked.hints)).toMatchObject({
      clip: { id: 'borderline' },
      project,
      outcome: null,
      isReady: false,
    });
    expect(checked.hints.get('uncertain')).toMatchObject({ priority: 'check', loop: [4.5, 9.5] });
    expect(outcomes.get('uncertain')).toEqual(says('try'));
  });

  it('asks only about the logged attempt on a borderline replay and keeps the cut', () => {
    const clips = ['attempt', 'send', 'unlogged', 'chosen'].map((id) =>
      film(id, 0, { outcome: id === 'chosen' ? 'try' : null }),
    );
    const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
    const hint = reviewEnding({ anchorMs: 9000, rank: 0.49, trimStartMs: 1000, trimEndMs: 13000 }, 20_000);
    if (!hint) {
      throw new Error('Expected a replay');
    }
    const outcomes = new Map([
      ['attempt', says('try')],
      ['send', says('send')],
    ]);
    const { defaults, hints } = reconcileEndings(clips, outcomes, {
      visited: new Set(clips.map(({ id }) => id)),
      hints: new Map(clips.map(({ id }) => [id, hint])),
    });
    expect(hints.get('attempt')).toMatchObject({
      priority: 'check',
      loop: [5.5, 10.5],
      trim: { startMs: 1000, endMs: 13000 },
    });
    expect(hints.get('unlogged')?.priority).toBe('replay');
    const readings = readClips(clips, matches, defaults, hints);
    expect(readings[0]).toMatchObject({ outcome: null, hint: 'check', isReady: false, project });
    expect(readings[2]).toMatchObject({ outcome: null, hint: null, isReady: false });
    const saved = acceptedReadings(readings);
    expect([...saved.keys()]).toEqual(['send', 'chosen']);
    expect(saved.get('send')?.outcome).toBe('send');
    expect(saved.get('chosen')?.outcome).toBe('try');
  });

  it('asks about each climber after splitting, including the original, and keeps manual answers', () => {
    const clips = ['source', 'first', 'second'].map((id) =>
      film(id, 0, { needsConfirmation: true, outcome: id === 'second' ? 'try' : null }),
    );
    const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
    const outcomes = new Map(clips.map(({ id }) => [id, says('send')]));
    const readings = readClips(clips, matches, outcomes);
    expect(readings.map(({ outcome }) => outcome)).toEqual([null, null, 'try']);
    expect([...acceptedReadings(readings).keys()]).toEqual(['second']);
  });

  it('keeps every logbook send and asks about an attempt that looks like a send', () => {
    const clips = ['high', 'low', 'missing-release', 'waiting', 'try', 'conflict', 'no-log'].map((id) => film(id, 0));
    const matches = new Map(clips.map(({ id }) => [id, match(noon)]));
    const outcomes = new Map(clips.slice(0, 6).map(({ id }, index) => [id, says(index < 4 ? 'send' : 'try')]));
    const possible: Ending = { priority: 'possible', loop: [1, 6] };
    const checked = {
      visited: new Set(['high', 'low', 'missing-release', 'try', 'conflict', 'no-log']),
      hints: new Map<string, Ending>([
        ['high', possible],
        ['low', { priority: 'replay', loop: [5, 10] }],
        ['conflict', possible],
        ['no-log', possible],
      ]),
    };
    const { hints, defaults } = reconcileEndings(clips, outcomes, checked);
    expect(hints.get('low')).toEqual({ priority: 'check', loop: [5, 10] });
    expect(hints.get('missing-release')).toEqual({ priority: 'check', loop: undefined });
    expect(hints.get('conflict')).toEqual({ priority: 'check', loop: [1, 6] });
    expect(hints.get('no-log')).toEqual(possible);
    expect([...acceptedReadings(readClips(clips, matches, defaults)).keys()]).toEqual([
      'high',
      'low',
      'missing-release',
      'waiting',
      'try',
    ]);
    expect(acceptedReadings(readClips(clips, matches, outcomes)).size).toBe(6);
    const marked = readClips([film('low', 0, { outcome: 'try' })], matches, defaults);
    expect(acceptedReadings(marked).get('low')?.outcome).toBe('try');
  });

  it('takes logged matches with a result and answers by hand, never a climb that was only lit', () => {
    const matches = new Map([
      ['a', match(noon)],
      ['b', match(null, { tickUuid: null })],
      ['c', match(noon)],
      ['e', match(noon)],
    ]);
    const outcomes = new Map([
      ['a', says('try')],
      ['b', says('send')],
      ['e', says('send')],
    ]);
    const other = { ...project, climbUuid: 'slab', tickUuid: null };
    const readings = readClips(
      [
        film('a', 0),
        film('b', 1),
        film('c', 2),
        film('d', 3, { project: other, outcome: 'send' }),
        film('e', 4, { missing: true }),
      ],
      matches,
      outcomes,
    );
    expect(readings.map(({ evidence }) => evidence)).toEqual(['log', 'lit', 'log', 'chosen', 'log']);
    expect([...acceptedReadings(readings)]).toEqual([
      ['a', { project, outcome: 'try' }],
      ['d', { project: other, outcome: 'send' }],
    ]);
  });

  it('puts a tapped answer over the suggested one', () => {
    const [reading] = readClips(
      [film('a', 0, { outcome: 'try' })],
      new Map([['a', match(noon)]]),
      new Map([['a', says('send')]]),
    );
    expect(reading).toMatchObject({ outcome: 'try', isReady: true });
  });
});

describe('who labels a video', () => {
  const possible: Ending = { priority: 'possible', loop: [1, 6] };
  const promoted: Ending = { ...possible, needsConfirmation: true };
  const unsure: Ending = { priority: 'check', needsConfirmation: true, loop: [1, 6] };
  const guess = (outcome: 'try' | 'send'): OutcomeSuggestion => ({ outcome, source: 'model', confidence: 0.95 });
  const disputed = (outcome: 'try' | 'send'): OutcomeSuggestion => ({ ...says(outcome), isDisputed: true });
  const read = (suggestion?: OutcomeSuggestion, scanned?: Ending | 'nothing', patch: Partial<ReviewClip> = {}) => {
    const clip = film('a', 0, { project, ...patch });
    const { defaults, hints } = reconcileEndings(
      clip.outcome ? [] : [clip],
      suggestion && new Map([['a', suggestion]]),
      scanned && { visited: new Set(['a']), hints: new Map(scanned === 'nothing' ? [] : [['a', scanned]]) },
    );
    const [{ outcome, hint, isReady }] = readClips([clip], new Map(), defaults, hints);
    return { outcome, hint, isReady };
  };
  const send = { outcome: 'send', isReady: true };
  const attempt = { outcome: 'try', isReady: true };
  const open = { outcome: null, isReady: false };

  it.each([
    ['a tap beats the logbook and the scan', says('send'), unsure, { outcome: 'try' }, { ...attempt, hint: null }],
    ['a logged send', says('send'), undefined, {}, { ...send, hint: null }],
    ['a logged send the scan agrees with', says('send'), possible, {}, { ...send, hint: null }],
    ['a logged send a second view agrees with', says('send'), promoted, {}, { ...send, hint: null }],
    ['a logged send with an unsure scan', says('send'), unsure, {}, { ...send, hint: 'check' }],
    ['a logged send without a finish in sight', says('send'), 'nothing', {}, { ...send, hint: 'check' }],
    ['a logged send the model doubts', disputed('send'), undefined, {}, { ...send, hint: 'check' }],
    ['a logged attempt', says('try'), 'nothing', {}, { ...attempt, hint: null }],
    ['a logged attempt the model doubts', disputed('try'), undefined, {}, { ...attempt, hint: 'check' }],
    // #9360: Save never files these as attempts without a tap.
    ['a logged attempt with an unsure scan', says('try'), unsure, {}, { ...open, hint: 'check' }],
    ['a logged attempt that looks like a send', says('try'), possible, {}, { ...open, hint: 'check' }],
    ['a guessed send', guess('send'), undefined, {}, { ...open, hint: 'send' }],
    ['a guessed send over an unsure scan', guess('send'), unsure, {}, { ...open, hint: 'send' }],
    ['a guessed attempt over the scan', guess('try'), possible, {}, { ...open, hint: null }],
    ['only a scan that sees a send', undefined, possible, {}, { ...open, hint: 'send' }],
    ['only an unsure scan', undefined, unsure, {}, { ...open, hint: 'check' }],
    ['nothing to go on', undefined, 'nothing', {}, { ...open, hint: null }],
    ['a shared recording', says('send'), possible, { needsConfirmation: true }, { ...open, hint: 'send' }],
    ['a video that is gone', undefined, possible, { missing: true }, { ...open, hint: null }],
  ] as const)('%s', (_, suggestion, scanned, patch, expected) => {
    expect(read(suggestion, scanned, patch)).toEqual(expected);
  });

  it('gives a send on the first tap where one is likely, and flips a label', () => {
    const taps = (clips: ReviewClip[], hints?: Map<string, Ending>) => {
      const readings = readClips(clips, new Map(), new Map(), hints);
      return groupReadings(readings, new Map(), () => noon).map((group) =>
        group.clips.map((reading) => tappedOutcome(reading, group)).join(' '),
      );
    };
    const on = (id: string, at: number, patch: Partial<ReviewClip> = {}) => film(id, at, { project, ...patch });
    expect(taps([on('a', 0), on('b', 1), on('c', 2)])).toEqual(['try try send']);
    expect(taps([on('a', 0, { outcome: 'send' }), on('b', 1)])).toEqual(['try try']);
    expect(taps([on('a', 0, { outcome: 'try' }), on('b', 1)])).toEqual(['send send']);
    // Without a climb there is no last try. A hint still counts, but an unsure finish does not.
    const hints = new Map([
      ['a', possible],
      ['b', unsure],
    ]);
    expect(taps([film('a', 0), film('b', 1)], hints)).toEqual(['send try']);
  });
});

describe('piles in the list', () => {
  it('keeps every try at a climb together and separate logs apart', () => {
    const matches = new Map([
      ['a', match(noon)],
      ['b', match(noon, { climbUuid: 'slab', tickUuid: 'slab' })],
      ['c', match(noon)],
      ['d', match(noon, { tickUuid: 'later' })],
    ]);
    expect(pile([film('a', 0), film('b', 5), film('c', 10), film('d', 60)], matches)).toEqual(['ac', 'b', 'd']);
  });

  it('asks once for videos without a climb that were filmed right after each other', () => {
    const matches = new Map([['m', match(noon)]]);
    expect(pile([film('a', 0), film('b', 4), film('c', 9), film('d', 20)])).toEqual(['abc', 'd']);
    expect(pile([film('a', 0), film('m', 1), film('b', 2)], matches)).toEqual(['a', 'm', 'b']);
    expect(pile([film('x', null), film('y', null)])).toEqual(['x', 'y']);
  });

  it('keeps a session that ran past midnight together', () => {
    const matches = new Map([
      ['a', match(noon)],
      ['b', match(noon)],
    ]);
    const midnight = 12 * 60;
    expect(pile([film('a', midnight - 2), film('b', midnight + 1)], matches)).toEqual(['ab']);
    expect(pile([film('a', midnight - 2), film('b', midnight + 1)])).toEqual(['ab']);
  });

  it('starts with the latest day, so last week never hides today', () => {
    const week = -7 * 24 * 60;
    expect(pile([film('a', week), film('b', week + 60), film('c', 0), film('d', 60), film('x', null)])).toEqual([
      'c',
      'd',
      'a',
      'b',
      'x',
    ]);
  });

  it('starts with the session the climber came from, also when later videos wait', () => {
    const matches = new Map([['m', match(noon, { sessionId: 'session' })]]);
    const readings = readClips([film('m', -300), film('a', 0), film('b', 200), film('x', null)], matches, new Map());
    const order = (startedAt: number | null, endedAt: number | null) =>
      groupReadings(readings, matches, () => noon, { id: 'session', startedAt, endedAt }).map(({ key, clips }) => {
        expect(key).toBeTruthy();
        return clips[0].clip.id;
      });
    // Its own log counts whatever the clock says, and so does warming up before the start.
    expect(order(noon + 30 * minute, noon + 60 * minute)).toEqual(['m', 'a', 'b', 'x']);
    expect(order(noon + 240 * minute, noon + 300 * minute)).toEqual(['m', 'b', 'a', 'x']);
    expect(order(null, null)).toEqual(['m', 'a', 'b', 'x']);
    // Without a recording time, it belongs to the session it was imported from.
    bringInto('session', 'x');
    expect(order(noon + 240 * minute, noon + 300 * minute)).toEqual(['m', 'b', 'x', 'a']);
  });
});

it('wraps from a likely send to unanswered videos without reopening skipped ones', () => {
  const rows = readClips(
    [film('a', 1), film('b', 2), film('c', 3), film('d', 4, { missing: true })],
    new Map(),
    new Map(),
  );
  const hints = new Map([
    ['c', { priority: 'possible' as const }],
    ['d', { priority: 'possible' as const }],
  ]);
  expect(nextReviewClip(rows, 'a', new Set(), hints)).toBe(rows[2]);
  expect(nextReviewClip(rows, 'c', new Set(['c']), hints)).toBe(rows[0]);
  expect(nextReviewClip(rows, 'a', new Set(['a', 'c']), hints)).toBe(rows[1]);
  expect(nextReviewClip(rows, 'b', new Set(['a', 'b', 'c']), hints)).toBeUndefined();
  const mixed = new Map<string, { priority: 'check' | 'possible' }>([...hints, ['b', { priority: 'check' }]]);
  expect(nextReviewClip(rows, 'a', new Set(), mixed)).toBe(rows[2]);
  expect(nextReviewClip(rows, 'c', new Set(['c']), mixed)).toBe(rows[1]);
});
