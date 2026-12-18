import { boardLayoutName, supportsPublicClimbLinks } from '@boardsesh/board-config';
import { isBoardConfigReleased } from '@boardsesh/board-config/visibility';
import { resolveRenderMirrored } from '@boardsesh/board-render';
import { boardClimbs } from '@boardsesh/db/schema';
import { formatGrade, formatGradeBand, formatGradeByDifficultyId } from '@boardsesh/play-view';
import { buildGradePyramid, buildTotals, createLocalCalendar, prepareTicks } from '@boardsesh/profile-stats';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { getClimbByUuid } from '../../db/queries/climbs/get-climb';
import { isValidBoardName } from '../../db/queries/util/table-select';
import { scopedClimbCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { selectProfileTickFacts } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import {
  buildClimbArt,
  buildPlaylistArt,
  isRenderableConfig,
  PLAYLIST_ART_PAGE_SIZE,
  PROFILE_FALLBACK_NAME,
  type PlaylistArtClimb,
  type PlaylistSummaryForCard,
} from '../og-family/card-model';
import { OG_PLAYLIST_CLIMBS, OG_PLAYLIST_GATE, OG_PROFILE_GATE } from '../og-family/documents';
import { readRecapData } from '../og-family/profile-recap-data';
import { parseProfileRecapRequest } from '../og-family/profile-recap-request';
import { gradeBars } from './grades';
import type { ArtworkInput } from './input';
import type { ArtworkModel } from './model';
import { loadSession } from './session';

async function loadClimb(input: Extract<ArtworkInput, { kind: 'climb' }>): Promise<ArtworkModel | null> {
  const { boardType, layoutId, sizeId, angle, gradeFormat } = input;
  const setIds = input.setIds.split(',').map(Number);
  const board = { layoutId, sizeId, setIds };
  if (
    !supportsPublicClimbLinks(boardType) ||
    !isBoardConfigReleased(boardType, board) ||
    !isRenderableConfig({ boardName: boardType, layoutId, sizeId, setIds: input.setIds })
  ) {
    return null;
  }

  const climb = await getClimbByUuid({
    board_name: boardType,
    layout_id: layoutId,
    size_id: sizeId,
    climb_uuid: input.id,
    angle,
  });
  if (
    !climb ||
    climb.is_hidden ||
    climb.is_draft ||
    (climb.compatibleSizeIds?.length && !climb.compatibleSizeIds.includes(sizeId)) ||
    climb.requiredSetIds?.some((setId) => !setIds.includes(setId))
  ) {
    return null;
  }

  // A by-uuid read can open an unlisted climb. Export only listed climbs,
  // checking the canonical id in case an old share has since been merged.
  const [listed] = await db
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.uuid, climb.uuid),
        eq(boardClimbs.boardType, boardType),
        scopedClimbCondition(boardClimbs, null, 'listed'),
      ),
    )
    .limit(1);
  if (!listed) {
    return null;
  }
  const art = buildClimbArt(boardType, climb.frames, board);
  if (!art) {
    return null;
  }
  const mirrored = resolveRenderMirrored({ boardName: boardType, layoutId, mirrored: input.mirrored });
  return {
    kind: 'climb',
    name: climb.name,
    board: boardLayoutName(boardType, layoutId),
    angle,
    grade: formatGrade(climb.difficulty, gradeFormat, boardType),
    setter: climb.setter_username || null,
    art: { ...art, mirrored },
  };
}

type Playlist = { name: string; boardType: string; isPublic: boolean; gradeSummary: PlaylistSummaryForCard };
type PublicProfile = { displayName: string | null; avatarUrl: string | null; isPrivate: boolean };
type DocumentRunner = typeof import('../og-family/run-document');

async function loadPlaylist(
  { id: playlistId, gradeFormat }: Extract<ArtworkInput, { kind: 'playlist' }>,
  { createAnonymousOgContext, runOgDocument }: DocumentRunner,
): Promise<ArtworkModel | null> {
  const context = createAnonymousOgContext();
  const { playlist } = await runOgDocument<{ playlist: Playlist | null }>(OG_PLAYLIST_GATE, { playlistId }, context);
  if (!playlist?.isPublic || !isValidBoardName(playlist.boardType)) {
    return null;
  }
  const { playlistClimbs } = await runOgDocument<{
    playlistClimbs: { totalCount: number; climbs: PlaylistArtClimb[] };
  }>(OG_PLAYLIST_CLIMBS, { input: { playlistId, page: 0, pageSize: PLAYLIST_ART_PAGE_SIZE } }, context);
  const { boardType, gradeSummary } = playlist;
  return {
    kind: 'playlist',
    name: playlist.name,
    climbCount: playlistClimbs.totalCount,
    gradeRange: formatGradeBand(gradeSummary?.p10Difficulty, gradeSummary?.p90Difficulty, gradeFormat, boardType),
    art: buildPlaylistArt(boardType, playlistClimbs.climbs),
  };
}

async function profileGate(userId: string, { createAnonymousOgContext, runOgDocument }: DocumentRunner) {
  const { publicProfile } = await runOgDocument<{ publicProfile: PublicProfile | null }>(
    OG_PROFILE_GATE,
    { userId },
    createAnonymousOgContext(),
  );
  return publicProfile;
}

async function loadProfile(
  { id: userId, gradeFormat }: Extract<ArtworkInput, { kind: 'profile' }>,
  runner: DocumentRunner,
): Promise<ArtworkModel | null> {
  const publicProfile = await profileGate(userId, runner);
  if (!publicProfile || publicProfile.isPrivate) {
    return null;
  }
  // Use the public profile's distinct climb counts, even when the owner shares.
  const rows = await selectProfileTickFacts(userId, null);
  const ticks = prepareTicks(
    rows.map(({ fact }) => fact),
    createLocalCalendar('UTC'),
  );
  const { sends, flashes, hardest } = buildTotals(ticks);
  return {
    kind: 'profile',
    name: publicProfile.displayName?.trim() || PROFILE_FALLBACK_NAME,
    avatarUrl: publicProfile.avatarUrl,
    sends,
    flashes,
    hardest: formatGradeByDifficultyId(hardest?.difficulty, gradeFormat, hardest?.boardType),
    bars: gradeBars(buildGradePyramid(ticks), gradeFormat),
  };
}

async function loadOwnerRecap(
  input: Extract<ArtworkInput, { kind: 'month' | 'year' }>,
  viewerId: string,
  runner: DocumentRunner,
): Promise<ArtworkModel | null> {
  // Use the same calendar and board filter validation as OG. The authenticated
  // account is always the subject. No client-provided account or signature.
  const params = new URLSearchParams({ [input.kind]: input.period, timeZone: input.timeZone });
  if (input.boardType) {
    params.set('boardType', input.boardType);
  }
  const request = parseProfileRecapRequest(viewerId, params, Date.now());
  if (!request || !(await profileGate(viewerId, runner))) {
    return null;
  }
  const result = await readRecapData(request, viewerId);
  if (!result) {
    return null;
  }
  const grade = result.data.hardest;
  const hardest = formatGradeByDifficultyId(grade?.difficulty, input.gradeFormat, grade?.boardType);
  return result.span === 'year'
    ? { kind: 'year', recap: result.data, hardest }
    : { kind: 'month', recap: result.data, hardest };
}

/** No public URLs or held card data. Every call passes the current visibility gates. */
export async function loadArtworkModel(input: ArtworkInput, viewerId: string | null): Promise<ArtworkModel | null> {
  if (input.kind === 'climb') {
    return loadClimb(input);
  }
  if (input.kind === 'session') {
    return viewerId ? loadSession(input, viewerId) : null;
  }
  // The document runner imports the schema, which registers this resolver.
  const runner = await import('../og-family/run-document');
  try {
    if (input.kind === 'playlist') {
      return await loadPlaylist(input, runner);
    }
    if (input.kind === 'profile') {
      return await loadProfile(input, runner);
    }
    if (!viewerId) {
      return null;
    }
    return await loadOwnerRecap(input, viewerId, runner);
  } catch (error) {
    if (error instanceof runner.OgFamilyNotFoundError) {
      return null;
    }
    throw error;
  }
}
