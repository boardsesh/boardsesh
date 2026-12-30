import { beforeAll, describe, expect, it } from 'vitest';
import i18next, { type TFunction } from 'i18next';
import feedEnUs from '@boardsesh/i18n/locales/en-US/feed.json';
import { elapsedShort, elapsedSpoken, liveNamesCopy, startedSpoken } from '../live-session-copy';

// The real en-US catalog through a real i18next instance, so plurals and
// interpolation are exercised exactly as they render in the app.
let t: TFunction<'feed'>;

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    fallbackLng: 'en-US',
    ns: ['feed'],
    defaultNS: 'feed',
    resources: { 'en-US': { feed: feedEnUs } },
    interpolation: { escapeValue: false },
  });
  t = instance.getFixedT('en-US', 'feed') as unknown as TFunction<'feed'>;
});

describe('liveNamesCopy', () => {
  it('renders each descriptor', () => {
    expect(liveNamesCopy({ kind: 'one', name: 'Priya N.', others: 0 }, t)).toEqual({
      names: 'Priya N.',
      extra: null,
      spoken: 'Priya N.',
    });
    expect(liveNamesCopy({ kind: 'two', first: 'Priya N.', second: 'Tom R.' }, t).names).toBe('Priya N. and Tom R.');
    expect(liveNamesCopy({ kind: 'justYou' }, t).names).toBe('Just you so far');
    expect(liveNamesCopy({ kind: 'youAnd', name: 'Priya N.' }, t).names).toBe('You and Priya N.');
  });

  it('keeps "+N" separate from the names and spells it out for VoiceOver', () => {
    expect(liveNamesCopy({ kind: 'one', name: 'Priya N.', others: 3 }, t)).toEqual({
      names: 'Priya N.',
      extra: '+3',
      spoken: 'Priya N. and 3 others',
    });
    expect(liveNamesCopy({ kind: 'you', others: 1 }, t)).toEqual({
      names: 'You',
      extra: '+1',
      spoken: 'You and 1 other',
    });
  });

  it('names an unnamed climber generically', () => {
    expect(liveNamesCopy({ kind: 'one', name: null, others: 0 }, t).names).toBe('A climber');
  });
});

describe('elapsed copy', () => {
  it('formats the short form', () => {
    expect(elapsedShort({ hours: 0, minutes: 12 }, t)).toBe('12m');
    expect(elapsedShort({ hours: 1, minutes: 5 }, t)).toBe('1h 5m');
    expect(elapsedShort({ hours: 2, minutes: 0 }, t)).toBe('2h');
  });

  it('says "Just started" inside the first minute instead of a bare 0m', () => {
    expect(elapsedShort({ hours: 0, minutes: 0 }, t)).toBe('Just started');
    expect(startedSpoken({ hours: 0, minutes: 0 }, t)).toBe('just started');
    expect(startedSpoken({ hours: 0, minutes: 3 }, t)).toBe('started 3 minutes ago');
  });

  it('spells units out for VoiceOver', () => {
    expect(elapsedSpoken({ hours: 0, minutes: 12 }, t)).toBe('12 minutes');
    expect(elapsedSpoken({ hours: 0, minutes: 1 }, t)).toBe('1 minute');
    expect(elapsedSpoken({ hours: 1, minutes: 5 }, t)).toBe('1 hour 5 minutes');
    expect(elapsedSpoken({ hours: 2, minutes: 0 }, t)).toBe('2 hours');
    expect(elapsedSpoken({ hours: 0, minutes: 0 }, t)).toBe('0 minutes');
  });
});
