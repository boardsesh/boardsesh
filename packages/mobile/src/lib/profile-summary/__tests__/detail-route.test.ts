import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../profile-scope-store';
import {
  PROFILE_DETAIL_PATHNAME,
  PROFILE_DETAIL_SECTION,
  parseProfileDetailKind,
  parseProfileDetailScope,
  parseProfileDetailSetup,
  profileDetailHref,
} from '../detail-route';

describe('parseProfileDetailKind', () => {
  it.each(['grades', 'climbing-days', 'months', 'top-sends', 'benchmarks'])('accepts %s', (kind) => {
    expect(parseProfileDetailKind(kind)).toBe(kind);
  });

  it.each([undefined, '', 'GRADES', 'logbook', 'grades/extra'])('rejects %s', (kind) => {
    expect(parseProfileDetailKind(kind)).toBeNull();
  });

  it('reads the first of a repeated param', () => {
    expect(parseProfileDetailKind(['months', 'grades'])).toBe('months');
  });
});

describe('parseProfileDetailScope', () => {
  it('reads no params as the default scope', () => {
    expect(parseProfileDetailScope({})).toBe(DEFAULT_PROFILE_SCOPE);
  });

  it('reads a full scope', () => {
    expect(parseProfileDetailScope({ period: 'month', month: '2026-11', boardType: 'kilter', layoutId: '1' })).toEqual({
      period: 'month',
      month: '2026-11',
      year: null,
      boardType: 'kilter',
      layoutId: 1,
    });
    expect(parseProfileDetailScope({ period: 'year', year: '2025' })).toEqual({
      period: 'year',
      month: null,
      year: 2025,
      boardType: null,
      layoutId: null,
    });
    expect(parseProfileDetailScope({ period: 'allTime', boardType: 'tension' })).toMatchObject({
      period: 'allTime',
      boardType: 'tension',
    });
  });

  it('drops fields the period does not read, and a layout without a board', () => {
    expect(parseProfileDetailScope({ period: 'allTime', month: '2026-11', year: '2025', layoutId: '4' })).toEqual({
      period: 'allTime',
      month: null,
      year: null,
      boardType: null,
      layoutId: null,
    });
  });

  it.each([
    { period: 'week' },
    { period: 'month', month: '2026-13' },
    { period: 'month', month: 'December' },
    { period: 'year', year: '25' },
    { period: 'year', year: '2025.5' },
    { boardType: 'Kilter Board' },
    { boardType: '../etc' },
    { boardType: 'kilter', layoutId: '0' },
    { boardType: 'kilter', layoutId: '-1' },
    { boardType: 'kilter', layoutId: 'one' },
  ])('falls back to the default scope for %o', (params) => {
    expect(parseProfileDetailScope(params)).toBe(DEFAULT_PROFILE_SCOPE);
  });
});

describe('profileDetailHref', () => {
  const SCOPES: ProfileScopeRequest[] = [
    DEFAULT_PROFILE_SCOPE,
    { period: 'month', month: '2026-10', year: null, boardType: null, layoutId: null },
    { period: 'year', month: null, year: 2025, boardType: 'kilter', layoutId: null },
    { period: 'year', month: null, year: null, boardType: null, layoutId: null },
    { period: 'allTime', month: null, year: null, boardType: 'tension', layoutId: 9 },
  ];

  it.each(SCOPES)('round-trips %o through the route params', (scope) => {
    const { pathname, params } = profileDetailHref('user-1', 'grades', scope);
    expect(pathname).toBe(PROFILE_DETAIL_PATHNAME);
    expect(params).toMatchObject({ userId: 'user-1', kind: 'grades' });
    expect(parseProfileDetailScope(params)).toEqual(scope);
  });

  it("sends no scope params for the default scope, so it reads the Profile's own cache entry", () => {
    expect(profileDetailHref('user-1', 'months', DEFAULT_PROFILE_SCOPE).params).toEqual({
      userId: 'user-1',
      kind: 'months',
    });
  });
});

describe('parseProfileDetailSetup', () => {
  it('reads a full setup', () => {
    expect(parseProfileDetailSetup({ setupBoardType: 'kilter', setupLayoutId: '1', setupAngle: '40' })).toEqual({
      boardType: 'kilter',
      layoutId: 1,
      angle: 40,
    });
    expect(parseProfileDetailSetup({ setupBoardType: 'tension', setupLayoutId: '10', setupAngle: '0' })).toEqual({
      boardType: 'tension',
      layoutId: 10,
      angle: 0,
    });
  });

  it.each([
    {},
    { setupBoardType: 'kilter', setupLayoutId: '1' },
    { setupBoardType: 'kilter', setupAngle: '40' },
    { setupLayoutId: '1', setupAngle: '40' },
    { setupBoardType: 'Kilter Board', setupLayoutId: '1', setupAngle: '40' },
    { setupBoardType: 'kilter', setupLayoutId: '0', setupAngle: '40' },
    { setupBoardType: 'kilter', setupLayoutId: '1', setupAngle: '91' },
    { setupBoardType: 'kilter', setupLayoutId: '1', setupAngle: '-5' },
    { setupBoardType: 'kilter', setupLayoutId: '1', setupAngle: '40.5' },
    { setupBoardType: 'kilter', setupLayoutId: '1', setupAngle: '140' },
  ])('drops a partial or malformed setup %o', (params) => {
    expect(parseProfileDetailSetup(params)).toBeNull();
  });

  it('round-trips a setup next to a scope', () => {
    const scope: ProfileScopeRequest = {
      period: 'month',
      month: '2026-10',
      year: null,
      boardType: 'kilter',
      layoutId: 1,
    };
    const setup = { boardType: 'kilter', layoutId: 1, angle: 45 };
    const { params } = profileDetailHref('user-1', 'benchmarks', scope, setup);
    expect(params).toMatchObject({
      kind: 'benchmarks',
      setupBoardType: 'kilter',
      setupLayoutId: '1',
      setupAngle: '45',
    });
    expect(parseProfileDetailSetup(params)).toEqual(setup);
    expect(parseProfileDetailScope(params)).toEqual(scope);
  });

  it('sends no setup params without a setup', () => {
    expect(profileDetailHref('user-1', 'benchmarks', DEFAULT_PROFILE_SCOPE).params).toEqual({
      userId: 'user-1',
      kind: 'benchmarks',
    });
  });
});

describe('PROFILE_DETAIL_SECTION', () => {
  it('reports each screen under its own section id', () => {
    expect(PROFILE_DETAIL_SECTION).toEqual({
      grades: 'grades',
      'climbing-days': 'climbingDays',
      months: 'months',
      'top-sends': 'topSends',
      benchmarks: 'benchmarks',
    });
  });
});
