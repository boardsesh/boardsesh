import { gzipSync, constants as zlibConstants } from 'node:zlib';
import { describe, expect, it } from 'vite-plus/test';
import { encodeGymMapSnapshot } from '../lib/gym-map-snapshot/encode';
import type { GymMapBoardRow, GymMapGymRow } from '../lib/gym-map-snapshot/query';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';

/**
 * The verdict's budget for the whole file: 150 KB gzipped on 3,500 gyms, about
 * a fifth more than the ~2,960 pinned gyms listed today. The fixture is built
 * to compress no better than the real data: names from a mix of words and
 * towns, slugs derived from them with the board suffix the sync adds, pins
 * spread over the world at full precision, and the board mix the replica shows
 * (MoonBoard at most gyms, Kilter next, then Tension and the long tail).
 * One gym in fifty carries a logo path built from two random uuids, which
 * gzip barely shrinks (about 60 B a logo): several times as many gyms as have
 * uploaded one today, so the budget keeps room as more of them do.
 */
const GZIP_BUDGET_BYTES = 150 * 1024;
const GYM_COUNT = 3_500;
const LOGO_SHARE = 0.02;

/** Deterministic PRNG (mulberry32), so the measured size never flakes. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS =
  'Boulder Climbing Rock Crag Wall Block Summit Gravity Crux Flash Onsight Project Chalk Grip Peak Ascent Vertical Edge Ledge Pinch Crimp Sloper Dyno Overhang Arete Basecamp Granite Limestone Sandstone Boulderwelt Kletterhalle Escalade Arrampicata Bloc Klimmen'.split(
    ' ',
  );
const KINDS = 'Gym Centre Climbing Bouldering Club Lab Hub House Factory Warehouse Studio Hall Loft Barn'.split(' ');
const SYLLABLES =
  'ka lo mi ne ru sa te vi bo da fe gu hi jo ku la ma no pe qui ro si tu va we xi yo za ber dor fen gar hol kin'.split(
    ' ',
  );
const COUNTRIES = 'Australia,United Kingdom,United States,Germany,France,Japan,Canada,Spain,Italy,AU,DE,US,GB,FR'.split(
  ',',
);

/** A random v4-shaped uuid from the seeded PRNG. */
function seededUuid(random: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The board mix by cumulative share: MoonBoard at most gyms, then Kilter, Tension and the long tail. */
const PRIMARY_TYPE_SHARES: ReadonlyArray<[number, string]> = [
  [0.55, 'moonboard'],
  [0.85, 'kilter'],
  [0.97, 'tension'],
  [1, 'grasshopper'],
];

function pickPrimaryType(roll: number): string {
  return PRIMARY_TYPE_SHARES.find(([share]) => roll < share)?.[1] ?? 'grasshopper';
}

function syntheticRows(): { gyms: GymMapGymRow[]; boards: GymMapBoardRow[] } {
  const random = seededRandom(8961);
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)];
  // An invented place name, 2–4 syllables: about as varied as real town names.
  const placeName = () => {
    const word = Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(SYLLABLES)).join('');
    return word.charAt(0).toUpperCase() + word.slice(1);
  };
  const towns = Array.from({ length: 1_500 }, placeName);
  const gyms: GymMapGymRow[] = [];
  const boards: GymMapBoardRow[] = [];
  const baseBoard = {
    ownerId: SYSTEM_BOARD_OWNER_ID,
    setIds: '1,20',
    angle: 40,
    isAngleAdjustable: true,
    hasKilterSource: false,
    hasAuroraWallSource: false,
    gymWallsCrawled: false,
    syncFrozen: false,
  };
  for (let id = 1; id <= GYM_COUNT; id++) {
    const town = pick(towns);
    const name = `${random() < 0.5 ? placeName() : pick(WORDS)} ${pick(KINDS)} ${random() < 0.6 ? town : pick(WORDS)}`;
    const primaryType = pickPrimaryType(random());
    const homeWall = random() < 0.03;
    gyms.push({
      id,
      slug: `${slugify(name)}-${primaryType}${random() < 0.2 ? `-${id}` : ''}`,
      name,
      latitude: random() * 120 - 50,
      longitude: random() * 360 - 180,
      address: homeWall ? null : `${Math.floor(random() * 300)} Some Road, ${town}, ${pick(COUNTRIES)}`,
      personListed: homeWall || random() < 0.07,
      runByGym: random() < 0.04,
      hasWebsite: random() < 0.13,
      logoUrl:
        random() < LOGO_SHARE
          ? `/static/gym-logos/${seededUuid(random)}.${seededUuid(random)}.${pick(['png', 'webp', 'jpg'])}`
          : null,
    });
    const boardTypes = [primaryType, ...(random() < 0.14 ? [pick(['kilter', 'tension', 'moonboard'])] : [])];
    for (const boardType of boardTypes) {
      boards.push({
        ...baseBoard,
        gymId: id,
        boardType,
        layoutId: boardType === 'kilter' ? pick([1, 8]) : pick([9, 10, 11]),
        sizeId: Math.floor(random() * 30) + 1,
        angle: Math.floor(random() * 14) * 5,
        isAngleAdjustable: random() < 0.8,
        hasKilterSource: boardType === 'kilter' && random() < 0.69,
        hasAuroraWallSource: boardType === 'tension' && random() < 0.95,
      });
    }
  }
  return { gyms, boards };
}

describe('gym map snapshot size', () => {
  it(`stays within ${GZIP_BUDGET_BYTES / 1024} KB gzipped on ${GYM_COUNT} gyms`, () => {
    const rows = syntheticRows();
    const snapshot = encodeGymMapSnapshot({ ...rows, visibilityFlags: {}, generatedAt: new Date(0).toISOString() });
    const json = Buffer.from(JSON.stringify(snapshot));
    const gzipped = gzipSync(json, { level: zlibConstants.Z_BEST_COMPRESSION });
    // Printed so a reviewer can read the measured size off the test log.
    const withLogo = snapshot.gyms.filter((row) => row.lg !== undefined).length;
    console.info(
      `[gym-map-snapshot] ${snapshot.gyms.length} gyms, ${withLogo} with a logo: ${json.length} B raw, ${gzipped.length} B gzip`,
    );
    expect(snapshot.gyms).toHaveLength(GYM_COUNT);
    expect(withLogo).toBeGreaterThan(GYM_COUNT * LOGO_SHARE * 0.9);
    expect(gzipped.length).toBeLessThanOrEqual(GZIP_BUDGET_BYTES);
  });
});
