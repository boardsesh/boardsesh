import { beforeAll, describe, expect, it } from 'vitest';
import { createInstance, type TFunction } from 'i18next';
import de from '../../../../../shared/i18n/locales/de/feed.json';
import feed from '../../../../../shared/i18n/locales/en-US/feed.json';
import es from '../../../../../shared/i18n/locales/es/feed.json';
import fr from '../../../../../shared/i18n/locales/fr/feed.json';
import it_ from '../../../../../shared/i18n/locales/it/feed.json';
import zhCN from '../../../../../shared/i18n/locales/zh-CN/feed.json';
import { boardWeekReason, boardWeekTagLabel } from '../board-week/board-week-reason';
import { weekRow } from './board-week-fixture';

let t: TFunction<'feed'>;
beforeAll(async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'en-US', ns: 'feed', defaultNS: 'feed', resources: { 'en-US': { feed } } });
  t = i18n.getFixedT('en-US', 'feed');
});

type Reason = Parameters<typeof boardWeekReason>[0];
const lines = (reason: Partial<Reason>, step: Parameters<typeof boardWeekReason>[1] = 'WEEK_AT_LEVEL') =>
  boardWeekReason(weekRow('a', reason).reason, step, t).spoken;

describe('why a climb is on the list', () => {
  it.each([
    ['CLIMBERS', 'WEEK_AT_LEVEL', '9 climbers this week · usually 2'],
    ['ASCENTS', 'WEEK_AT_LEVEL', '9 ascents this week · usually 2'],
    ['CLIMBERS', 'MONTH_AT_LEVEL', '9 climbers this month · usually 2'],
    ['ASCENTS', 'MONTH_ALL_GRADES', '9 ascents this month · usually 2'],
  ] as const)('says what Trending counted: %s, %s', (countKind, step, expected) => {
    expect(lines({ countKind }, step)).toEqual([expected]);
  });

  it('counts one in the singular and leaves out a usual of under one', () => {
    expect(lines({ count: 1, usualCount: 0.3 })).toEqual(['1 climber this week']);
  });

  it('counts everything on New, with no usual', () => {
    expect(lines({ isNew: true, countKind: 'ASCENTS', count: 12, usualCount: null }, 'MONTH_AT_LEVEL')).toEqual([
      '12 ascents',
    ]);
    expect(lines({ isNew: true, count: 3, usualCount: null, isSetterFollowed: true })).toEqual([
      '3 climbers · by a setter you follow',
    ]);
    expect(lines({ isNew: true, countKind: 'ASCENTS', count: 0, usualCount: null, isSetterFollowed: true })).toEqual([
      'New from a setter you follow',
    ]);
  });

  it('names up to three followed climbers and counts the rest', () => {
    const followedClimbers = ['Alex', 'Sam', 'Kim'].map((displayName) => ({
      id: displayName,
      displayName,
      avatarUrl: null,
    }));
    expect(lines({ followedClimberCount: 5, followedClimbers })[1]).toBe('Alex, Sam, Kim +2 logged\u00a0it');
    expect(lines({ followedClimberCount: 1, followedClimbers: followedClimbers.slice(0, 1) })[1]).toBe(
      'Alex logged\u00a0it',
    );
    expect(
      lines({ followedClimberCount: 2, followedClimbers: [{ id: 'x', displayName: null, avatarUrl: null }] })[1],
    ).toBe('2 climbers you follow logged\u00a0it');
  });

  it.each([
    ['es', es, ['1 escalador', '9 escaladores'], ['1 escalador esta semana', '9 escaladores esta semana']],
    ['fr', fr, ['1 grimpeur', '9 grimpeurs'], ['1 grimpeur cette semaine', '9 grimpeurs cette semaine']],
    [
      'de',
      de,
      ['1 Kletterer*in', '9 Kletterer*innen'],
      ['1 Kletterer*in diese Woche', '9 Kletterer*innen diese Woche'],
    ],
    ['it', it_, ['1 climber', '9 climber'], ['1 climber questa settimana', '9 climber questa settimana']],
    ['zh-CN', zhCN, ['1 位攀爬者', '9 位攀爬者'], ['本周 1 位攀爬者', '本周 9 位攀爬者']],
  ])('counts one and several in %s', async (locale, catalogue, drawn, spoken) => {
    const i18n = createInstance();
    await i18n.init({ lng: locale, ns: 'feed', defaultNS: 'feed', resources: { [locale]: { feed: catalogue } } });
    const localised = i18n.getFixedT(locale, 'feed');
    const said = [1, 9].map((count) =>
      boardWeekReason(weekRow('a', { count, usualCount: null }).reason, 'WEEK_AT_LEVEL', localised),
    );
    expect(said).toEqual(drawn.map((words, index) => ({ drawn: words, spoken: [spoken[index]] })));
  });

  it('has room for one line on a card: who logged it before how many did', () => {
    const { reason } = weekRow('a', {
      followedClimberCount: 1,
      followedClimbers: [{ id: 'alex', displayName: 'Alex', avatarUrl: null }],
    });
    expect(boardWeekReason(reason, 'WEEK_AT_LEVEL', t)).toEqual({
      drawn: 'Alex logged\u00a0it',
      spoken: ['9 climbers this week · usually 2', 'Alex logged\u00a0it'],
    });
  });

  it.each([
    ['this week needs no saying under This week', 'CLIMBERS', 'WEEK_AT_LEVEL', '9 climbers'],
    ['nor for ascents', 'ASCENTS', 'WEEK_AT_LEVEL', '9 ascents'],
    ['a count over a month says so', 'CLIMBERS', 'MONTH_AT_LEVEL', '9 climbers this month'],
    ['at every grade too', 'ASCENTS', 'MONTH_ALL_GRADES', '9 ascents this month'],
  ] as const)('draws the count on its own: %s', (_why, countKind, step, expected) => {
    expect(boardWeekReason(weekRow('a', { countKind }).reason, step, t).drawn).toBe(expected);
  });

  it('draws one name and a number for the rest', () => {
    const followedClimbers = ['Alex', 'Sam'].map((displayName) => ({ id: displayName, displayName, avatarUrl: null }));
    const { reason } = weekRow('a', { followedClimberCount: 2, followedClimbers });
    expect(boardWeekReason(reason, 'WEEK_AT_LEVEL', t).drawn).toBe('Alex +1 logged\u00a0it');
  });

  it.each([
    ['YOUR_PROJECT', 'Your project'],
    ['IN_YOUR_RANGE', 'In your range'],
    ['A_STEP_UP', 'A step up'],
    ['AT_YOUR_BEST', 'At your best'],
    [null, null],
    ['FROM_A_NEWER_SERVER', null],
  ])('tags %s', (tag, expected) => {
    expect(boardWeekTagLabel(tag as Reason['tag'], t)).toBe(expected);
  });
});
