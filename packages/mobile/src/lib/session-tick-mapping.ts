import { parseFramesSegments } from '@boardsesh/board-constants/hold-states';
import { type useRouter } from 'expo-router';
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import type { ClimbListItemClimb } from '../components/ClimbListItemContent';
import { renderBoardToPlaylistConfig } from './playlists/board-details-for-playlist';

type Router = ReturnType<typeof useRouter>;

/**
 * Adapt a session tick into the permissive `ClimbListItemClimb` shape the shared
 * climb-list visual (thumbnail + name + colorized grade) consumes. Mirrors
 * LogbookRow's `ascentToClimb`. Returns null without frames — the host then
 * falls back to the plain text row (e.g. MoonBoard, which has no bundled art).
 *
 * The logger's personal `quality` is deliberately NOT surfaced as the community
 * star average, so `quality_average` stays '0' (the row hides the star when 0).
 *
 * The session rows resolve their grade directly from the tick with
 * useSessionTickGrade, including when no frames are available. Keep the mapped
 * climb safe for other grade consumers too. The backend folds consensus into
 * tick.difficulty when the climber logged no grade, so only a null difficulty
 * leaves room for a Boardsesh fallback.
 */
export function sessionTickToClimb(tick: SessionDetailTick): ClimbListItemClimb | null {
  if (!tick.frames) {
    return null;
  }
  const isUngraded = tick.difficulty == null;
  return {
    uuid: tick.climbUuid,
    name: tick.climbName ?? '',
    frames: tick.frames,
    framesCount: parseFramesSegments(tick.frames).length,
    difficulty: tick.difficultyName ?? '',
    ascensionist_count: 0,
    quality_average: '0',
    setter_username: tick.setterUsername ?? '',
    // A number, as the catalogue has it: the row marks no benchmark for a grade by its name.
    benchmark_difficulty: tick.isBenchmark && tick.difficulty != null ? String(tick.difficulty) : null,
    mirrored: tick.isMirror,
    is_no_match: tick.isNoMatch,
    // Carries campus / any-feet / no-kickboard badges onto the row; when
    // non-null ClimbAttributeIcons derives ⊘ from it (same rule as the server).
    characteristics: tick.characteristics ?? null,
    ...(isUngraded
      ? { boardseshDifficulty: tick.boardseshDifficulty, boardseshConfidence: tick.boardseshConfidence }
      : {}),
  };
}

/**
 * Navigate to the climb-detail route for a session tick. `SessionDetailTick`
 * only carries `boardType` + `layoutId`, so we resolve the renderable size/sets
 * from the tick's resolved `renderBoard`, else the layout default. Returns
 * early — without navigating — for boards the bundled config can't resolve
 * (e.g. MoonBoard), matching the playlist behaviour of falling back cleanly.
 */
export function navigateToSessionClimb(router: Router, tick: SessionDetailTick): void {
  const config = renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard);
  if (!config) {
    return;
  }
  router.push({
    pathname: '/(tabs)/climbs/[climbUuid]',
    params: {
      climbUuid: tick.climbUuid,
      boardName: config.boardName,
      layoutId: String(config.layoutId),
      sizeId: String(config.sizeId),
      setIds: config.setIds.join(','),
      angle: String(tick.angle),
    },
  });
}
