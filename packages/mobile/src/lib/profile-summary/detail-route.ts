import type { ProfileSummaryTapSection } from '@boardsesh/analytics';
import type { ProfilePeriod } from '@boardsesh/profile-stats';
import {
  DEFAULT_PROFILE_SCOPE,
  isDefaultProfileScope,
  normaliseProfileScope,
  type ProfileScopeRequest,
} from '../profile-scope-store';

// The detail screens a Profile card opens (#8682). Each one reads the same query the Profile did,
// with the same scope, so the scope travels in the route. Benchmarks also carries the setup its
// card showed, so the screen opens on it.

export const PROFILE_DETAIL_KINDS = ['grades', 'climbing-days', 'months', 'top-sends', 'benchmarks'] as const;
export type ProfileDetailKind = (typeof PROFILE_DETAIL_KINDS)[number];
/** The screens that draw the Profile's own summary. Benchmarks reads its own query. */
export type ProfileSummaryDetailKind = Exclude<ProfileDetailKind, 'benchmarks'>;

/** The `Profile Section Tapped` section each screen's See all reports. */
export const PROFILE_DETAIL_SECTION = {
  grades: 'grades',
  'climbing-days': 'climbingDays',
  months: 'months',
  'top-sends': 'topSends',
  benchmarks: 'benchmarks',
} as const satisfies Record<ProfileDetailKind, ProfileSummaryTapSection>;

export const PROFILE_DETAIL_PATHNAME = '/users/[userId]/summary/[kind]';

type RouteParam = string | string[] | undefined;
export type ProfileDetailRouteParams = Partial<
  Record<
    | 'kind'
    | 'userId'
    | 'period'
    | 'month'
    | 'year'
    | 'boardType'
    | 'layoutId'
    | 'setupBoardType'
    | 'setupLayoutId'
    | 'setupAngle',
    RouteParam
  >
>;

/** The benchmark setup a Benchmarks screen opens on: one board, layout and angle. */
export type ProfileDetailSetup = { boardType: string; layoutId: number; angle: number };

const PERIODS: readonly ProfilePeriod[] = ['month', 'year', 'allTime'];
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_PATTERN = /^\d{4}$/;
const LAYOUT_PATTERN = /^[1-9]\d{0,8}$/;
// Board types are lowercase ids: `kilter`, `tension`, `moonboard`, `spray`.
const BOARD_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const ANGLE_PATTERN = /^\d{1,2}$/;

const firstOf = (param: RouteParam): string | undefined => (Array.isArray(param) ? param[0] : param);

export function parseProfileDetailKind(param: RouteParam): ProfileDetailKind | null {
  const kind = firstOf(param);
  return PROFILE_DETAIL_KINDS.find((candidate) => candidate === kind) ?? null;
}

/**
 * The scope a detail screen asks for. A param that is missing reads as the default's; a param that is
 * malformed (a hand-typed link, an older build's link) drops the whole scope back to the default, so a
 * bad link opens the Profile's own view of this month and never crashes or asks the server for nonsense.
 */
export function parseProfileDetailScope(params: ProfileDetailRouteParams): ProfileScopeRequest {
  const period = firstOf(params.period);
  const month = firstOf(params.month);
  const year = firstOf(params.year);
  const boardType = firstOf(params.boardType);
  const layoutId = firstOf(params.layoutId);

  const periodValid = period === undefined || PERIODS.some((candidate) => candidate === period);
  const monthValid = month === undefined || MONTH_PATTERN.test(month);
  const yearValid = year === undefined || YEAR_PATTERN.test(year);
  const boardValid = boardType === undefined || BOARD_PATTERN.test(boardType);
  const layoutValid = layoutId === undefined || LAYOUT_PATTERN.test(layoutId);
  if (!periodValid || !monthValid || !yearValid || !boardValid || !layoutValid) {
    return DEFAULT_PROFILE_SCOPE;
  }
  return normaliseProfileScope({
    period: (period as ProfilePeriod | undefined) ?? 'month',
    month: month ?? null,
    year: year === undefined ? null : Number(year),
    boardType: boardType ?? null,
    layoutId: layoutId === undefined ? null : Number(layoutId),
  });
}

/**
 * The setup a Benchmarks screen opens on, or null to let the server pick the default. All three
 * params or none: a partial or malformed setup (a hand-typed link) is dropped, never half-used.
 */
export function parseProfileDetailSetup(params: ProfileDetailRouteParams): ProfileDetailSetup | null {
  const boardType = firstOf(params.setupBoardType);
  const layoutId = firstOf(params.setupLayoutId);
  const angle = firstOf(params.setupAngle);
  if (
    boardType === undefined ||
    layoutId === undefined ||
    angle === undefined ||
    !BOARD_PATTERN.test(boardType) ||
    !LAYOUT_PATTERN.test(layoutId) ||
    !ANGLE_PATTERN.test(angle) ||
    Number(angle) > 90
  ) {
    return null;
  }
  return { boardType, layoutId: Number(layoutId), angle: Number(angle) };
}

/** Route params for one scope. The default scope sends none, so its key is the Profile's own. */
export function profileDetailHref(
  userId: string,
  kind: ProfileDetailKind,
  scope: ProfileScopeRequest,
  setup?: ProfileDetailSetup | null,
) {
  const normalised = normaliseProfileScope(scope);
  const params: Record<string, string> = { userId, kind };
  if (!isDefaultProfileScope(normalised)) {
    params.period = normalised.period;
    if (normalised.month !== null) {
      params.month = normalised.month;
    }
    if (normalised.year !== null) {
      params.year = String(normalised.year);
    }
    if (normalised.boardType !== null) {
      params.boardType = normalised.boardType;
    }
    if (normalised.layoutId !== null) {
      params.layoutId = String(normalised.layoutId);
    }
  }
  if (setup) {
    params.setupBoardType = setup.boardType;
    params.setupLayoutId = String(setup.layoutId);
    params.setupAngle = String(setup.angle);
  }
  return { pathname: PROFILE_DETAIL_PATHNAME, params } as const;
}
