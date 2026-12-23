// Another climber's rung and points as data (#8409): the follower-line run
// only on another climber's line and only for a rung of 1 or more, nothing
// at all for a null standing, the shelf row's words and accessibility label,
// and the compare sheet's "You" row in each of its three forms.
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Translate } from '../../../contributions/contribution-row-model';
import {
  buildCompareSheetModel,
  buildPublicPointsShelfModel,
  compareOwnerOf,
  followerLineRung,
  publicRungOf,
  type PublicContributionStanding,
} from '../public-points-model';

let t: Translate;
const PRIYA_STANDING: PublicContributionStanding = { rung: 6, lifetimePoints: 1240 };
const PRIYA = compareOwnerOf('Priya Raman', null);

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    ns: ['contributions'],
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  t = (key, options) => instance.t(key, options);
});

describe('publicRungOf', () => {
  it('returns a rung of 1 or more', () => {
    expect(publicRungOf({ rung: 1, lifetimePoints: 25 })).toBe(1);
    expect(publicRungOf(PRIYA_STANDING)).toBe(6);
  });

  it('hides a null standing and any rung under 1', () => {
    expect(publicRungOf(null)).toBeNull();
    expect(publicRungOf(undefined)).toBeNull();
    expect(publicRungOf({ rung: 0, lifetimePoints: 12 })).toBeNull();
    expect(publicRungOf({ rung: -1, lifetimePoints: 0 })).toBeNull();
  });
});

describe('followerLineRung', () => {
  it("runs on another climber's line", () => {
    expect(followerLineRung(PRIYA_STANDING, 'other')).toBe(6);
  });

  it('never runs on your own line', () => {
    expect(followerLineRung(PRIYA_STANDING, 'self')).toBeNull();
  });

  it('draws no run for a null standing or a rung under 1', () => {
    expect(followerLineRung(null, 'other')).toBeNull();
    expect(followerLineRung({ rung: 0, lifetimePoints: 20 }, 'other')).toBeNull();
  });
});

describe('buildPublicPointsShelfModel', () => {
  it('reads "Rung 6" and "1,240 points", with the compare label', () => {
    expect(buildPublicPointsShelfModel(PRIYA_STANDING, t, 'en-US')).toEqual({
      title: 'Rung 6',
      points: '1,240 points',
      accessibilityLabel: 'Rung 6, 1,240 points. Shows how you compare.',
    });
  });

  it('draws nothing for null or a rung under 1', () => {
    expect(buildPublicPointsShelfModel(null, t, 'en-US')).toBeNull();
    expect(buildPublicPointsShelfModel({ rung: 0, lifetimePoints: 12 }, t, 'en-US')).toBeNull();
  });
});

describe('buildCompareSheetModel', () => {
  it('heads with their rung and points from every board, their row then yours', () => {
    const model = buildCompareSheetModel(
      PRIYA,
      PRIYA_STANDING,
      { name: 'Sam Okafor', standing: { rung: 4, lifetimePoints: 260 } },
      t,
      'en-US',
    );
    expect(model.title).toBe('Rung 6');
    expect(model.summary).toBe('Priya has 1,240 points from every board.');
    expect(model.rows.map((row) => [row.name, row.rung, row.points])).toEqual([
      ['Priya', 'Rung 6', '1,240'],
      ['You', 'Rung 4', '260'],
    ]);
    expect(model.rows[0]?.avatarName).toBe('Priya Raman');
    expect(model.rows[1]?.avatarName).toBe('Sam Okafor');
    expect(model.rows[0]?.accessibilityLabel).toBe('Priya, Rung 6, 1,240 points');
    expect(model.rows[1]?.accessibilityLabel).toBe('You, Rung 4, 260 points. Opens your points.');
  });

  it('reads "First rung at 25 points" for a viewer below it', () => {
    const model = buildCompareSheetModel(
      PRIYA,
      PRIYA_STANDING,
      { name: 'Sam Okafor', standing: { rung: null, lifetimePoints: 12 } },
      t,
      'en-US',
    );
    const you = model.rows[1];
    expect(you?.rung).toBe('First rung at 25 points');
    expect(you?.points).toBe('12');
    expect(you?.accessibilityLabel).toBe('You, 12 points, first rung at 25 points. Opens your points.');
  });

  it('leaves the You row out for no viewer', () => {
    const model = buildCompareSheetModel(PRIYA, PRIYA_STANDING, null, t, 'en-US');
    expect(model.rows.map((row) => row.key)).toEqual(['owner']);
  });
});

describe('compareOwnerOf', () => {
  it('names the owner by first word and keeps the whole name for initials', () => {
    expect(compareOwnerOf('  Priya Raman ', 'https://example.com/a.png')).toEqual({
      name: 'Priya',
      avatarName: 'Priya Raman',
      avatarUri: 'https://example.com/a.png',
    });
  });

  it('keeps a name with no space whole', () => {
    expect(compareOwnerOf('priya_r', null)).toEqual({ name: 'priya_r', avatarName: 'priya_r', avatarUri: null });
  });

  it('reads the first-name copy into the sheet', () => {
    const model = buildCompareSheetModel(compareOwnerOf('Priya Raman', null), PRIYA_STANDING, null, t, 'en-US');
    expect(model.summary).toBe('Priya has 1,240 points from every board.');
    expect(model.rows[0]?.name).toBe('Priya');
    expect(model.rows[0]?.avatarName).toBe('Priya Raman');
  });
});
