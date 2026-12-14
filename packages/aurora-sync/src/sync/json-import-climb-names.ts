import { and, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbs, boardClimbStats } from '@boardsesh/db/schema';
import type { AuroraBoardName } from '@boardsesh/shared-schema';

const FALLBACK_NAME_CHUNK_SIZE = 50;
const MIN_FALLBACK_NAME_KEY_LENGTH = 3;

export type ClimbNameResolutionCandidate = {
  uuid: string;
  name: string | null;
  ascensionistCount: number | null;
  isListed: boolean | null;
  isDraft: boolean | null;
  userId: string | null;
};

type ClimbNameResolutionMatch = {
  uuid: string;
  count: number;
  tier: number;
};

// ---------------------------------------------------------------------------
// Climb name normalization
// ---------------------------------------------------------------------------

const VARIATION_SELECTOR_AND_JOINER_PATTERN = /\u{200D}|\u{FE0E}|\u{FE0F}/gu;
const EMOJI_AND_PRESENTATION_PATTERN = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\u{200D}|\u{FE0E}|\u{FE0F}/gu;
const EMOJI_PLACEHOLDER_REGEX_SOURCE = '[\\p{Extended_Pictographic}\\p{Emoji_Presentation}\\u200d\\ufe0e\\ufe0f]+';

function compactResolutionName(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function normalizeAuroraExportClimbNameForResolution(name: string): string {
  return compactResolutionName(name.replace(/\?/g, '').replace(VARIATION_SELECTOR_AND_JOINER_PATTERN, ''));
}

export function normalizeBoardClimbNameForAuroraExportResolution(name: string): string {
  return compactResolutionName(name.replace(EMOJI_AND_PRESENTATION_PATTERN, ''));
}

function boardClimbNameHasEmojiForAuroraExportResolution(name: string): boolean {
  return name.replace(EMOJI_AND_PRESENTATION_PATTERN, '') !== name;
}

function escapeRegExpPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildQuestionPlaceholderRegExp(name: string): RegExp {
  const source = name.split(/\?+/g).map(escapeRegExpPattern).join(EMOJI_PLACEHOLDER_REGEX_SOURCE);
  return new RegExp(`^${source}$`, 'u');
}

export function doesBoardClimbNameMatchAuroraQuestionPlaceholder(exportName: string, boardClimbName: string): boolean {
  if (!boardClimbNameHasEmojiForAuroraExportResolution(boardClimbName)) {
    return false;
  }

  const exportKey = normalizeAuroraExportClimbNameForResolution(exportName);
  const boardClimbKey = normalizeBoardClimbNameForAuroraExportResolution(boardClimbName);
  if (exportKey !== boardClimbKey) {
    return false;
  }

  return buildQuestionPlaceholderRegExp(exportName.normalize('NFKC')).test(boardClimbName.normalize('NFKC'));
}

// Escape LIKE/ILIKE metacharacters so export names are matched literally except
// for Aurora's `?` placeholders, which we intentionally turn into wildcards.
function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/[_%]/g, (match) => `\\${match}`);
}

function buildQuestionPlaceholderLikePattern(name: string): string | null {
  const normalizedKey = normalizeAuroraExportClimbNameForResolution(name);
  if (normalizedKey.length < MIN_FALLBACK_NAME_KEY_LENGTH) {
    return null;
  }

  const pattern = escapeLikePattern(name).replace(/\?+/g, '%');
  return pattern.includes('%') ? pattern : null;
}

export function isClimbNameResolutionCandidateAllowed(
  candidate: ClimbNameResolutionCandidate,
  userId?: string,
): boolean {
  const isNonDraft = candidate.isDraft !== true;
  const isCatalogOrPublic = isNonDraft && (candidate.isListed === true || candidate.userId == null);
  const isUsersOwnClimb = userId != null && candidate.userId === userId;
  return isCatalogOrPublic || isUsersOwnClimb;
}

function getClimbNameResolutionCandidateTier(candidate: ClimbNameResolutionCandidate, userId?: string): number {
  const isNonDraft = candidate.isDraft !== true;
  if (isNonDraft && candidate.isListed === true) {
    return 3;
  }
  if (userId != null && candidate.userId === userId) {
    return 2;
  }
  if (isNonDraft && candidate.userId == null) {
    return 1;
  }
  return 0;
}

function isBetterClimbNameResolutionCandidate(
  candidate: ClimbNameResolutionCandidate,
  candidateMatch: ClimbNameResolutionMatch,
  existingMatch?: ClimbNameResolutionMatch,
): boolean {
  if (!existingMatch) {
    return true;
  }
  if (candidateMatch.tier !== existingMatch.tier) {
    return candidateMatch.tier > existingMatch.tier;
  }
  if (candidateMatch.count !== existingMatch.count) {
    return candidateMatch.count > existingMatch.count;
  }
  return candidate.uuid < existingMatch.uuid;
}

function addClimbNameResolutionCandidate(
  nameToMatch: Map<string, ClimbNameResolutionMatch>,
  exportName: string,
  candidate: ClimbNameResolutionCandidate,
  userId?: string,
): void {
  if (!candidate.name || !isClimbNameResolutionCandidateAllowed(candidate, userId)) {
    return;
  }

  const candidateMatch: ClimbNameResolutionMatch = {
    uuid: candidate.uuid,
    count: candidate.ascensionistCount ?? 0,
    tier: getClimbNameResolutionCandidateTier(candidate, userId),
  };
  const existingMatch = nameToMatch.get(exportName);

  if (isBetterClimbNameResolutionCandidate(candidate, candidateMatch, existingMatch)) {
    nameToMatch.set(exportName, candidateMatch);
  }
}

export function resolveQuestionPlaceholderClimbNameForCandidates(
  exportName: string,
  candidates: ClimbNameResolutionCandidate[],
  userId?: string,
): string | null {
  const exportKey = normalizeAuroraExportClimbNameForResolution(exportName);
  if (exportKey.length < MIN_FALLBACK_NAME_KEY_LENGTH) {
    return null;
  }

  const nameToMatch = new Map<string, ClimbNameResolutionMatch>();
  for (const candidate of candidates) {
    if (!candidate.name) {
      continue;
    }
    if (!doesBoardClimbNameMatchAuroraQuestionPlaceholder(exportName, candidate.name)) {
      continue;
    }
    addClimbNameResolutionCandidate(nameToMatch, exportName, candidate, userId);
  }

  return nameToMatch.get(exportName)?.uuid ?? null;
}

// ---------------------------------------------------------------------------
// Climb name resolution
// ---------------------------------------------------------------------------

export async function resolveClimbNames(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  boardType: AuroraBoardName,
  climbNames: string[],
  userId?: string,
): Promise<Map<string, string>> {
  if (climbNames.length === 0) {
    return new Map();
  }

  // Track best match across all chunks.
  const nameToMatch = new Map<string, ClimbNameResolutionMatch>();

  const eligibleCatalogOrPublicFilter = and(
    or(eq(boardClimbs.isDraft, false), isNull(boardClimbs.isDraft)),
    or(eq(boardClimbs.isListed, true), isNull(boardClimbs.userId)),
  );

  // Batch in chunks of 500 to avoid overly large IN clauses
  const chunkSize = 500;
  for (let i = 0; i < climbNames.length; i += chunkSize) {
    const chunk = climbNames.slice(i, i + chunkSize);

    // Query exact name matches with stats to pick the most popular when
    // duplicates exist. Aurora catalog climbs can be delisted after a user
    // logged them, so non-draft catalog rows stay eligible even when
    // is_listed=false.
    const catalogOrPublicFilter = and(
      eq(boardClimbs.boardType, boardType),
      inArray(boardClimbs.name, chunk),
      eligibleCatalogOrPublicFilter,
    );

    // Also match the user's own imported/local climbs so ascents/circuits
    // referencing them resolve.
    const userOwnedFilter = userId
      ? and(eq(boardClimbs.boardType, boardType), inArray(boardClimbs.name, chunk), eq(boardClimbs.userId, userId))
      : undefined;

    const whereClause = userOwnedFilter ? or(catalogOrPublicFilter, userOwnedFilter) : catalogOrPublicFilter;

    const results = await db
      .select({
        uuid: boardClimbs.uuid,
        name: boardClimbs.name,
        ascensionistCount: boardClimbStats.ascensionistCount,
        isListed: boardClimbs.isListed,
        isDraft: boardClimbs.isDraft,
        userId: boardClimbs.userId,
      })
      .from(boardClimbs)
      .leftJoin(
        boardClimbStats,
        and(eq(boardClimbStats.climbUuid, boardClimbs.uuid), eq(boardClimbStats.boardType, boardClimbs.boardType)),
      )
      .where(whereClause);

    for (const row of results) {
      if (!row.name) {
        continue;
      }
      addClimbNameResolutionCandidate(nameToMatch, row.name, row, userId);
    }
  }

  const unresolvedQuestionNames = climbNames.filter((name) => !nameToMatch.has(name) && name.includes('?'));
  if (unresolvedQuestionNames.length > 0) {
    await resolveQuestionPlaceholderClimbNames(
      db,
      boardType,
      unresolvedQuestionNames,
      eligibleCatalogOrPublicFilter,
      nameToMatch,
      userId,
    );
  }

  // Convert to simple name -> uuid map
  return new Map([...nameToMatch].map(([name, match]) => [name, match.uuid]));
}

async function resolveQuestionPlaceholderClimbNames(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  boardType: AuroraBoardName,
  climbNames: string[],
  eligibleCatalogOrPublicFilter: ReturnType<typeof and>,
  nameToMatch: Map<string, ClimbNameResolutionMatch>,
  userId?: string,
): Promise<void> {
  const fallbackRequests = climbNames
    .map((name) => ({
      name,
      normalizedKey: normalizeAuroraExportClimbNameForResolution(name),
      pattern: buildQuestionPlaceholderLikePattern(name),
    }))
    .filter(
      (
        request,
      ): request is {
        name: string;
        normalizedKey: string;
        pattern: string;
      } => request.pattern != null && request.normalizedKey.length >= MIN_FALLBACK_NAME_KEY_LENGTH,
    );

  for (let i = 0; i < fallbackRequests.length; i += FALLBACK_NAME_CHUNK_SIZE) {
    const chunk = fallbackRequests.slice(i, i + FALLBACK_NAME_CHUNK_SIZE);
    const patterns = new Set<string>();

    for (const request of chunk) {
      patterns.add(request.pattern);
    }

    const namePatternFilters = [...patterns].map((pattern) => ilike(boardClimbs.name, pattern));
    const userOwnedFilter = userId ? eq(boardClimbs.userId, userId) : undefined;
    const eligibilityFilter = userOwnedFilter
      ? or(eligibleCatalogOrPublicFilter, userOwnedFilter)
      : eligibleCatalogOrPublicFilter;

    const results = await db
      .select({
        uuid: boardClimbs.uuid,
        name: boardClimbs.name,
        ascensionistCount: boardClimbStats.ascensionistCount,
        isListed: boardClimbs.isListed,
        isDraft: boardClimbs.isDraft,
        userId: boardClimbs.userId,
      })
      .from(boardClimbs)
      .leftJoin(
        boardClimbStats,
        and(eq(boardClimbStats.climbUuid, boardClimbs.uuid), eq(boardClimbStats.boardType, boardClimbs.boardType)),
      )
      .where(and(eq(boardClimbs.boardType, boardType), eligibilityFilter, or(...namePatternFilters)));

    for (const row of results) {
      if (!row.name) {
        continue;
      }

      for (const request of chunk) {
        if (!doesBoardClimbNameMatchAuroraQuestionPlaceholder(request.name, row.name)) {
          continue;
        }
        addClimbNameResolutionCandidate(nameToMatch, request.name, row, userId);
      }
    }
  }
}
