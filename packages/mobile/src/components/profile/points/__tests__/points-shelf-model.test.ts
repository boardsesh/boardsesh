// The Points shelf's words (#8409): the Your points header's own rung line and
// progress, the first-rung lines below it, one accessibility label per row,
// the three figures, and the newest dated history rows.
import { FIRST_RUNG_AT, LIFETIME_PERIOD, rungFloor } from '@boardsesh/contribution-points';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  STORY_EMPTY_STANDING,
  STORY_NEW_CLIMBER_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_STANDING,
} from '../../../../dev/fixtures/contributions';
import type { Translate } from '../../../contributions/contribution-row-model';
import { buildPointsShelfModel, recentContributionGroups } from '../points-shelf-model';

let t: Translate;

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  t = (key, options) => instance.t(key, options);
});

describe('buildPointsShelfModel', () => {
  it('words the rung row as the Your points header does, read out as one element', () => {
    const rung4 = rungFloor(4);
    const rung5 = rungFloor(5);
    const model = buildPointsShelfModel(STORY_STANDING, [], t, 'en-GB');
    expect(model.title).toBe('Rung 4');
    expect(model.progress).toBe(`260 points · ${rung5 - 260} to Rung 5`);
    expect(model.progressFraction).toBeCloseTo((260 - rung4) / (rung5 - rung4));
    expect(model.rowAccessibilityLabel).toBe(`Rung 4, 260 points, ${rung5 - 260} to Rung 5. Opens your points.`);
    expect(model.recentRows).toEqual([]);
  });

  it('gives the rung, the points and this month as figures', () => {
    const model = buildPointsShelfModel(STORY_STANDING, [], t, 'en-GB');
    expect(model.figures.map(({ value, caption }) => [value, caption])).toEqual([
      ['4', 'Rung'],
      ['260', 'Points'],
      ['+79', 'This month'],
    ]);
    expect(model.figuresAccessibilityLabel).toBe('Rung 4, 260 points, 79 points this month');
  });

  it('says what earns points before the first point, with an empty track', () => {
    const model = buildPointsShelfModel(STORY_EMPTY_STANDING, [], t, 'en-GB');
    expect(model.title).toBe(`First rung at ${FIRST_RUNG_AT} points`);
    expect(model.progress).toBe('Sends, ratings and beta videos earn points');
    expect(model.progressFraction).toBe(0);
    expect(model.rowAccessibilityLabel).toBe(
      `First rung at ${FIRST_RUNG_AT} points. Sends, ratings and beta videos earn points. Opens your points.`,
    );
    expect(model.figures.map(({ value }) => value)).toEqual(['–', '0', '0']);
  });

  it('counts what is left below the first rung, naming the first rung once', () => {
    const model = buildPointsShelfModel(STORY_NEW_CLIMBER_STANDING, [], t, 'en-GB');
    const left = FIRST_RUNG_AT - 12;
    expect(model.title).toBe(`First rung at ${FIRST_RUNG_AT} points`);
    expect(model.progress).toBe(`12 points · ${left} to go`);
    expect(model.progressFraction).toBeCloseTo(12 / FIRST_RUNG_AT);
    expect(model.rowAccessibilityLabel).toBe(
      `First rung at ${FIRST_RUNG_AT} points, 12 points, ${left} to go. Opens your points.`,
    );
    expect(model.rowAccessibilityLabel.match(/first rung/gi)).toHaveLength(1);
    expect(model.rowAccessibilityLabel).not.toContain('Rung 1');
  });

  it('says "point" for one point', () => {
    const model = buildPointsShelfModel({ ...STORY_NEW_CLIMBER_STANDING, lifetimePoints: 1 }, [], t, 'en-GB');
    expect(model.progress).toBe(`1 point · ${FIRST_RUNG_AT - 1} to go`);
  });

  it('shows the two newest history rows from the first page', () => {
    const model = buildPointsShelfModel(STORY_STANDING, STORY_POPULATED_GROUPS, t, 'en-GB');
    expect(model.recentRows.map((row) => row.title)).toEqual(['Crimpy Boi', '4 first sends']);
  });
});

describe('recentContributionGroups', () => {
  it('puts dated groups before the "All time" invite groups the server sends first', () => {
    expect(STORY_POPULATED_GROUPS[0]?.period).toBe(LIFETIME_PERIOD);
    const recent = recentContributionGroups(STORY_POPULATED_GROUPS);
    expect(recent.map((group) => group.period)).toEqual(['2026-12-18', '2026-12-16']);
  });

  it('falls back to invite groups when nothing dated is loaded', () => {
    const invites = STORY_POPULATED_GROUPS.filter((group) => group.period === LIFETIME_PERIOD);
    expect(recentContributionGroups(invites)).toEqual(invites);
  });
});
