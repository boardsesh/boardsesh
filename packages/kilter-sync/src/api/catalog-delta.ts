import { KilterApiError } from './errors';
import { catalogGetJson, type KilterCatalogClimb, type KilterCatalogStat } from './kilter-rest';

/** The app's literal POST route: productName is a body field, not a path parameter. */
const DELTA_PATH = '/api/climbs/climbdetails/productName/edges';

export type KilterCatalogDeltaQuery = {
  productName: string;
  edgeLeft: number;
  edgeRight: number;
  edgeBottom: number;
  edgeTop: number;
  limit: number;
  offset: number;
  excludeProductLayoutUuid: string | null;
  prioritizedProductLayoutUuid: string | null;
  /** Return what changed after this moment; null asks for everything. */
  lastUpdatedAt: string | null;
};

/** One changed climb, with the statistic of one angle when Kilter sent it. */
export type KilterCatalogDeltaRecord = {
  climb: KilterCatalogClimb;
  stat: KilterCatalogStat | null;
};

const REQUIRED_STRINGS = [
  'climbUuid',
  'climbConcat',
  'name',
  'productName',
  'productLayoutUuid',
  'createdAt',
  'updatedAt',
];
const REQUIRED_NUMBERS = ['edgeLeft', 'edgeRight', 'edgeBottom', 'edgeTop', 'frameCount', 'framesPace'];
const REQUIRED_BOOLEANS = ['allowMatch', 'isDraft', 'isListed'];
const OPTIONAL_STRINGS = ['description', 'origin', 'username', 'userUuid', 'faUsername', 'faAt'];
const STAT_NUMBERS = ['currentDifficultyId', 'difficultyAverage', 'qualityAverage'];
const OPTIONAL_NUMBERS = ['accumulatedHoldSetValue', 'angle', ...STAT_NUMBERS];

const isFiniteNumber = (candidate: unknown): boolean => typeof candidate === 'number' && Number.isFinite(candidate);
const isString = (candidate: unknown): boolean => typeof candidate === 'string';

/**
 * Strict on purpose. A refresh moves the checkpoint past every row it read, so a
 * row it misread would stay wrong until the next full import.
 */
function parseDeltaRow(raw: unknown, rowIndex: number): KilterCatalogDeltaRecord {
  const invalid = (field: string): never => {
    throw new KilterApiError('unknown', `catalog delta row ${rowIndex}: invalid ${field}`);
  };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid('row');
  }
  const fields = raw as Record<string, unknown>;
  const requireEach = (names: string[], accepts: (candidate: unknown) => boolean) => {
    for (const name of names) {
      if (!accepts(fields[name])) {
        invalid(name);
      }
    }
  };
  const orAbsent = (accepts: (candidate: unknown) => boolean) => (candidate: unknown) =>
    candidate == null || accepts(candidate);
  requireEach(REQUIRED_STRINGS, isString);
  requireEach(REQUIRED_NUMBERS, isFiniteNumber);
  requireEach(REQUIRED_BOOLEANS, (candidate) => typeof candidate === 'boolean');
  requireEach(OPTIONAL_STRINGS, orAbsent(isString));
  requireEach(OPTIONAL_NUMBERS, orAbsent(isFiniteNumber));
  requireEach(['isDeleted'], (candidate) => candidate === undefined || typeof candidate === 'boolean');

  // `angle` is the climb's own angle; `derivativeAngle` is the statistic's.
  const hasStat = fields.derivativeAngle !== undefined;
  if (hasStat) {
    requireEach(['derivativeAngle'], Number.isInteger);
    requireEach(['ascentCount'], (candidate) => Number.isSafeInteger(candidate) && (candidate as number) >= 0);
    requireEach(STAT_NUMBERS, (candidate) => candidate !== undefined);
  } else if (fields.ascentCount !== undefined) {
    invalid('derivativeAngle');
  }

  const row = raw as Omit<KilterCatalogClimb, 'isDeleted'> &
    Partial<KilterCatalogStat> & { isDeleted?: boolean; derivativeAngle?: number };
  return {
    climb: {
      climbUuid: row.climbUuid,
      climbConcat: row.climbConcat,
      name: row.name,
      description: row.description ?? '',
      edgeLeft: row.edgeLeft,
      edgeRight: row.edgeRight,
      edgeBottom: row.edgeBottom,
      edgeTop: row.edgeTop,
      frameCount: row.frameCount,
      framesPace: row.framesPace,
      userUuid: row.userUuid ?? null,
      username: row.username ?? null,
      productName: row.productName,
      productLayoutUuid: row.productLayoutUuid,
      allowMatch: row.allowMatch,
      isDraft: row.isDraft,
      isListed: row.isListed,
      isDeleted: row.isDeleted ?? false,
      accumulatedHoldSetValue: row.accumulatedHoldSetValue ?? null,
      origin: row.origin ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
    stat: hasStat
      ? {
          climbUuid: row.climbUuid,
          angle: row.derivativeAngle as number,
          ascentCount: row.ascentCount as number,
          currentDifficultyId: row.currentDifficultyId ?? null,
          difficultyAverage: row.difficultyAverage ?? null,
          qualityAverage: row.qualityAverage ?? null,
          faUsername: row.faUsername ?? null,
          faAt: row.faAt ?? null,
        }
      : null,
  };
}

/**
 * What changed on one product and size since `lastUpdatedAt`. Kilter ignores the
 * paging fields: on 2026-11-08 a request with limit=1 returned 4,156 rows,
 * including statistics-only changes to old climbs. So consume the whole response,
 * and never derive a cursor from a climb's `updatedAt`.
 */
export async function fetchCatalogDelta(
  accessToken: string,
  query: KilterCatalogDeltaQuery,
  signal?: AbortSignal,
): Promise<KilterCatalogDeltaRecord[]> {
  const rows = await catalogGetJson(DELTA_PATH, accessToken, signal, query);
  if (!Array.isArray(rows)) {
    throw new KilterApiError('unknown', 'catalog delta response must be an array');
  }
  return rows.map(parseDeltaRow);
}
