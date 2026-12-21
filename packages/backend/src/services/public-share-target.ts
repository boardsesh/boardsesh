import { sharedClimbUuidSql } from '../graphql/resolvers/shared/sql-expressions';
import {
  classifyClimbBoardCompatibility,
  findUnknownSetupField,
  getRoutableBoardAngles,
  supportsPublicClimbLinks,
  toBoardName,
} from '@boardsesh/board-config';
import { isBoardConfigReleased } from '@boardsesh/board-config/visibility';
import {
  playlistVisibilityCondition,
  publicClimbCondition,
  resolveCanonicalClimbUuid,
  resourceAccessCondition,
  sprayClimbVisibilityCondition,
  unavailableCatalogClimbCondition,
} from '@boardsesh/db/queries';
import { boardClimbs, boardseshTicks, playlists, sprayWalls, sprayWallVersions } from '@boardsesh/db/schema';
import { buildReadableClimbViewPath, generateSlugFromText } from '@boardsesh/play-view/readable-url-utils';
import type { ShareTarget } from '@boardsesh/play-view/short-links';
import { and, eq, isNotNull, isNull, not } from 'drizzle-orm';
import { db } from '../db/client';
import { followBoardMergeChain, isRowAnonReadable } from '../graphql/resolvers/board-presence/shared';
import { sessionTickVisibleCondition } from '../graphql/resolvers/shared/activity-privacy';
import { resolveBoardBySlug } from '../graphql/resolvers/shared/board-lookup';
import { resolveCanonicalGymBySlug, resolveCanonicalGymByUuid } from '../graphql/resolvers/social/gyms';
import { canAccessResourceWithoutLink, canViewUserActivity } from './privacy';

type PublicDestination = { target: ShareTarget; path: string; playlistName?: string };

// Check the current public listing on the primary, even for a previously issued
// code. By-reference reads admit unlisted climbs and even drafts on a shared wall.
export function listedClimb() {
  return and(
    publicClimbCondition(boardClimbs),
    eq(boardClimbs.isHidden, false),
    not(unavailableCatalogClimbCondition()),
    sprayClimbVisibilityCondition(boardClimbs, null),
  );
}

async function readClimb(boardName: string, layoutId: number, climbUuid: string) {
  // Retired MoonBoard angle IDs can point through several aliases.
  const canonicalUuid =
    boardName === 'moonboard'
      ? await resolveCanonicalClimbUuid(db, boardName, climbUuid)
      : sharedClimbUuidSql(boardName, climbUuid);
  const [climb] = await db
    .select({
      uuid: boardClimbs.uuid,
      name: boardClimbs.name,
      layoutId: boardClimbs.layoutId,
      compatibleSizeIds: boardClimbs.compatibleSizeIds,
      requiredSetIds: boardClimbs.requiredSetIds,
      frames: boardClimbs.frames,
    })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.uuid, canonicalUuid),
        eq(boardClimbs.boardType, boardName),
        eq(boardClimbs.layoutId, layoutId),
        listedClimb(),
      ),
    )
    .limit(1);
  return climb;
}

async function catalogDestination(target: Extract<ShareTarget, { kind: 'climb' }>): Promise<PublicDestination | null> {
  const boardName = toBoardName(target.boardName);
  const config = { layoutId: target.layoutId, sizeId: target.sizeId, setIds: target.setIds.split(',').map(Number) };
  if (
    !boardName ||
    boardName === 'spray' ||
    !supportsPublicClimbLinks(boardName) ||
    !getRoutableBoardAngles(boardName).includes(target.angle) ||
    !isBoardConfigReleased(boardName, config) ||
    findUnknownSetupField(boardName, config)
  ) {
    return null;
  }
  const climb = await readClimb(boardName, target.layoutId, target.climbUuid);
  if (
    !climb ||
    climb.requiredSetIds?.some((setId) => !config.setIds.includes(setId)) ||
    classifyClimbBoardCompatibility({ ...config, boardName }, climb) === 'incompatible'
  ) {
    return null;
  }
  const canonical = { ...target, climbUuid: climb.uuid };
  return { target: canonical, path: buildReadableClimbViewPath({ ...canonical, climbName: climb.name }) };
}

async function publishedSprayWall(boardUuid: string, layoutId: number): Promise<boolean> {
  const [wall] = await db
    .select({ id: sprayWalls.id })
    .from(sprayWalls)
    .innerJoin(sprayWallVersions, eq(sprayWalls.currentVersionId, sprayWallVersions.id))
    .where(
      and(
        eq(sprayWalls.boardUuid, boardUuid),
        eq(sprayWalls.layoutId, layoutId),
        isNull(sprayWalls.deletedAt),
        isNull(sprayWalls.hiddenAt),
        isNotNull(sprayWalls.publicPhotoKey),
        eq(sprayWallVersions.wallId, sprayWalls.id),
        eq(sprayWallVersions.status, 'published'),
      ),
    )
    .limit(1);
  return !!wall;
}

async function boardDestination(target: ShareTarget & { kind: 'board' | 'spray' }): Promise<PublicDestination | null> {
  // Once issued, the link belongs to the UUID. A reused slug cannot inherit it.
  const uuid = target.kind === 'board' ? target.placeUuid : target.boardUuid;
  const board = uuid ? await followBoardMergeChain(uuid) : await resolveBoardBySlug(target.slug);
  if (!board || !(await canAccessResourceWithoutLink('board', board.uuid, null))) {
    return null;
  }
  const boardName = toBoardName(board.boardType);
  if (!boardName || (target.angle !== undefined && !getRoutableBoardAngles(boardName).includes(target.angle))) {
    return null;
  }
  if (boardName === 'spray') {
    if (
      (target.angle !== undefined && board.angle !== target.angle) ||
      !isRowAnonReadable(board) ||
      !(await publishedSprayWall(board.uuid, board.layoutId))
    ) {
      return null;
    }
  } else if (
    target.kind === 'spray' ||
    !isBoardConfigReleased(boardName, {
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds.split(',').map(Number),
    })
  ) {
    return null;
  }

  const base = `/b/${encodeURIComponent(board.slug)}`;
  if (target.kind === 'board') {
    return {
      target: { ...target, slug: board.slug, placeUuid: board.uuid },
      path: target.angle === undefined ? base : `${base}/${target.angle}/list`,
    };
  }
  const climb = await readClimb('spray', board.layoutId, target.climbUuid);
  if (!climb) {
    return null;
  }
  const name = generateSlugFromText(climb.name || 'spray Climb');
  const segment = name ? `${name}-${climb.uuid}` : climb.uuid;
  return {
    target: { ...target, slug: board.slug, boardUuid: board.uuid, climbUuid: climb.uuid },
    path: `${base}/${target.angle}/view/${encodeURIComponent(segment)}`,
  };
}

/** Used at issuance and on every native or browser lookup. No viewer or link privileges. */
export async function getPublicShareTarget(target: ShareTarget): Promise<PublicDestination | null> {
  switch (target.kind) {
    case 'climb':
      return catalogDestination(target);
    case 'spray':
    case 'board':
      return boardDestination(target);
    case 'gym': {
      const gym = target.placeUuid
        ? await resolveCanonicalGymByUuid(target.placeUuid)
        : await resolveCanonicalGymBySlug(target.slug);
      if (!gym?.slug || !gym.isPublic || !gym.isListed) {
        return null;
      }
      return {
        target: { ...target, placeUuid: gym.uuid, slug: gym.slug },
        path: `/gym/${encodeURIComponent(gym.slug)}`,
      };
    }
    case 'profile':
      return (await canViewUserActivity(null, target.id))
        ? { target, path: `/profile/${encodeURIComponent(target.id)}` }
        : null;
    case 'setter': {
      const [climb] = await db
        .select({ uuid: boardClimbs.uuid })
        .from(boardClimbs)
        .where(and(eq(boardClimbs.setterUsername, target.id), eq(boardClimbs.isDraft, false), listedClimb()))
        .limit(1);
      return climb ? { target, path: `/setter/${encodeURIComponent(target.id)}` } : null;
    }
    case 'playlist': {
      const [playlist] = await db
        .select({ uuid: playlists.uuid, name: playlists.name })
        .from(playlists)
        .where(and(eq(playlists.uuid, target.id), eq(playlists.isPublic, true), playlistVisibilityCondition(null)))
        .limit(1);
      return playlist
        ? { target, playlistName: playlist.name, path: `/playlists/${encodeURIComponent(playlist.uuid)}` }
        : null;
    }
    case 'session': {
      // Anonymous recap access alone allows an unlisted session to anyone with
      // its long URL. Short codes require a public audience AND a visible tick.
      const [tick] = await db
        .select({ uuid: boardseshTicks.uuid })
        .from(boardseshTicks)
        .where(
          and(
            eq(boardseshTicks.sessionId, target.id),
            resourceAccessCondition('session', boardseshTicks.sessionId, null, { allowUnlistedLink: false }),
            sessionTickVisibleCondition(null),
          ),
        )
        .limit(1);
      return tick ? { target, path: `/session/${encodeURIComponent(target.id)}` } : null;
    }
  }
}
