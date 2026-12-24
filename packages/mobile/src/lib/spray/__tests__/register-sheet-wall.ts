import type { UserBoard } from '@boardsesh/shared-schema';
import {
  LIVE_SPRAY_WALL_ARCHIVE_STATE,
  registerSprayWall,
  sprayWallViewerGeneration,
  type SprayWallArchiveState,
} from '../spray-wall-registry';

/** Match the loader's viewer and share fields, including the hidden-wall redaction. */
export function registerSheetWall(
  board: UserBoard,
  archive: Partial<SprayWallArchiveState> = {},
  hiddenAt: string | null = null,
) {
  const { uuid, layoutId, angle, slug, isPublic, isUnlisted, canEdit, ownerId } = board;
  registerSprayWall(layoutId, {
    wallUuid: uuid,
    angle,
    version: 1,
    versionId: 1,
    photoWidth: 100,
    photoHeight: 100,
    photoUrl: 'https://example.invalid/wall.jpg',
    photoThumbUrl: null,
    photoExpiresAt: '2099-01-01T00:00:00.000Z',
    holds: [],
    viewerAccess: { canEdit: canEdit === true, generation: sprayWallViewerGeneration() },
    whereabouts: { ownerId },
    hiddenAt,
    share: slug && !hiddenAt ? { slug, isPublic, isUnlisted } : null,
    archive: { ...LIVE_SPRAY_WALL_ARCHIVE_STATE, ...archive },
  });
}
