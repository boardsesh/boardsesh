export const PHYSICAL_GYM_MATCH_DISTANCE_METERS = 20;

/**
 * Guarded second match tier for the location-sync importer.
 *
 * The unconditional 20 m tier only catches cross-provider pins that land almost
 * on top of each other. Prod data shows the same physical gym drifts 40–90 m
 * between providers, so a wider tier is needed to stop every new provider
 * minting a twin. To avoid false merges in dense urban areas the wider tier only
 * fires for a specific, non-generic name (see {@link GENERIC_GYM_NAMES}).
 */
export const GYM_MATCH_GUARDED_DISTANCE_METERS = 150;

const EARTH_RADIUS_METERS = 6_371_000;
const MISSING_CREATED_AT = Number.POSITIVE_INFINITY;

/** An explicit merge only needs identity, metadata and ranking signals. */
export type GymMergeCandidate = {
  id: number;
  uuid: string;
  name: string;
  address: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  description: string | null;
  imageUrl: string | null;
  createdAt: Date | string | null;
  boardCount: number;
  memberCount: number;
  followerCount: number;
  commentCount: number;
};

export type CanonicalGymCandidate = GymMergeCandidate & {
  latitude: number;
  longitude: number;
};

export type PhysicalGymCluster<T extends CanonicalGymCandidate> = {
  normalizedName: string;
  gyms: T[];
};

export function normalizeGymName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Normalized names too generic to safely match at the guarded (150 m) tier.
 * Entries are already normalized (lowercase, single-spaced) and matched EXACTLY
 * on the whole name (see {@link isGenericGymName}) — never as a substring, so
 * `Kilter Kingpin` or `Tension Climbing Co` are NOT generic and still dedupe at
 * 150 m.
 *
 * INCLUSION CRITERION — board-brand names and homewall genericisms, NOT
 * gym-chain names. A home wall gets named after the board on it (`kilter`,
 * `moonboard`, `moon board`, `grasshopper`, `decoy`, `soill`) or after where it
 * lives (`garage`, `cellar`, `home wall`), so those collide across unrelated
 * setups all over a city — denylisting them is safe. A real gym CHAIN
 * (Touchstone, etc.) is the opposite case: its provider pins DO drift 40–90 m
 * and MUST auto-merge, so a chain name must never go in this set even though it
 * "looks brand-y". When adding an entry, ask: is this a board brand / homewall
 * word, or the name of a real gym business? Only the former belongs here.
 *
 * Trade-off: a commercial gym named exactly `Tension` or `Moon` won't auto-merge
 * across providers at the guarded tier; it still merges at the 20 m tier, and
 * the admin dedup queue catches the rest.
 *
 * NOTE (cross-PR): #3701 declares this same `GENERIC_GYM_NAMES` set here too.
 * Whoever merges second reconciles the two to the union of both lists — but the
 * union must still exclude gym-chain names (e.g. `touchstone`) per the criterion
 * above.
 */
export const GENERIC_GYM_NAMES: ReadonlySet<string> = new Set<string>([
  'home wall',
  'homewall',
  'home',
  'garage',
  'cellar',
  'basement',
  'kilter',
  'kilter board',
  'tension',
  'tension board',
  'moonboard',
  'moon board',
  'moon',
  'grasshopper',
  'decoy',
  'soill',
]);

/**
 * True when a gym name is too generic to match at the guarded (150 m) tier.
 * Normalizes first, so casing and repeated whitespace never matter.
 */
export function isGenericGymName(name: string): boolean {
  return GENERIC_GYM_NAMES.has(normalizeGymName(name));
}

export function hasText(value: string | null): boolean {
  return value !== null && value.trim().length > 0;
}

function createdAtMillis(value: Date | string | null): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'string' && value.length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : MISSING_CREATED_AT;
  }
  return MISSING_CREATED_AT;
}

export function distanceMeters(
  first: { latitude: number; longitude: number },
  second: { latitude: number; longitude: number },
): number {
  const firstLatitudeRadians = (first.latitude * Math.PI) / 180;
  const secondLatitudeRadians = (second.latitude * Math.PI) / 180;
  const latitudeDeltaRadians = ((second.latitude - first.latitude) * Math.PI) / 180;
  const longitudeDeltaRadians = ((second.longitude - first.longitude) * Math.PI) / 180;

  const haversine =
    Math.sin(latitudeDeltaRadians / 2) ** 2 +
    Math.cos(firstLatitudeRadians) * Math.cos(secondLatitudeRadians) * Math.sin(longitudeDeltaRadians / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function gymCompletenessScore(candidate: GymMergeCandidate): number {
  let score = 0;
  if (hasText(candidate.address)) {
    score += 100;
  }
  if (hasText(candidate.imageUrl)) {
    score += 40;
  }
  if (hasText(candidate.description)) {
    score += 25;
  }
  if (hasText(candidate.contactEmail)) {
    score += 15;
  }
  if (hasText(candidate.contactPhone)) {
    score += 15;
  }
  score += candidate.boardCount * 2;
  score += candidate.memberCount;
  score += candidate.followerCount;
  score += candidate.commentCount;
  return score;
}

export function compareCanonicalGymCandidates(
  firstCandidate: GymMergeCandidate,
  secondCandidate: GymMergeCandidate,
): number {
  const scoreDifference = gymCompletenessScore(secondCandidate) - gymCompletenessScore(firstCandidate);
  if (scoreDifference !== 0) {
    return scoreDifference;
  }

  const createdAtDifference = createdAtMillis(firstCandidate.createdAt) - createdAtMillis(secondCandidate.createdAt);
  if (createdAtDifference !== 0) {
    return createdAtDifference;
  }

  return firstCandidate.id - secondCandidate.id;
}

export function chooseCanonicalGymCandidate<T extends CanonicalGymCandidate>(candidates: T[]): T | null {
  return [...candidates].sort(compareCanonicalGymCandidates)[0] ?? null;
}

export function groupPhysicalGymCandidates<T extends CanonicalGymCandidate>(
  candidates: T[],
  maxDistanceMeters = PHYSICAL_GYM_MATCH_DISTANCE_METERS,
): Array<PhysicalGymCluster<T>> {
  const candidatesByName = new Map<string, T[]>();

  for (const candidate of candidates) {
    const normalizedName = normalizeGymName(candidate.name);
    const matchingNameCandidates = candidatesByName.get(normalizedName) ?? [];
    matchingNameCandidates.push(candidate);
    candidatesByName.set(normalizedName, matchingNameCandidates);
  }

  const clusters: Array<PhysicalGymCluster<T>> = [];
  for (const [normalizedName, matchingNameCandidates] of candidatesByName) {
    const nameClusters: Array<PhysicalGymCluster<T>> = [];
    const sortedCandidates = [...matchingNameCandidates].sort((firstCandidate, secondCandidate) => {
      const latitudeDifference = firstCandidate.latitude - secondCandidate.latitude;
      if (latitudeDifference !== 0) {
        return latitudeDifference;
      }
      const longitudeDifference = firstCandidate.longitude - secondCandidate.longitude;
      if (longitudeDifference !== 0) {
        return longitudeDifference;
      }
      return firstCandidate.id - secondCandidate.id;
    });

    for (const candidate of sortedCandidates) {
      const existingCluster = nameClusters.find((cluster) =>
        cluster.gyms.every((clusterCandidate) => distanceMeters(candidate, clusterCandidate) <= maxDistanceMeters),
      );

      if (existingCluster) {
        existingCluster.gyms.push(candidate);
      } else {
        nameClusters.push({ normalizedName, gyms: [candidate] });
      }
    }

    clusters.push(...nameClusters.filter((cluster) => cluster.gyms.length > 1));
  }

  return clusters.sort((firstCluster, secondCluster) =>
    firstCluster.normalizedName.localeCompare(secondCluster.normalizedName),
  );
}
