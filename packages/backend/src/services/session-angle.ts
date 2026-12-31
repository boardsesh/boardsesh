import { normaliseSetIds } from '@boardsesh/board-config';
import { GraphQLError } from 'graphql';
import { boardAngleInputSchemaFor } from '../validation/schemas/boards';
import { parseSessionBoardPath, type ParsedBoardConfig } from './session-board';

type LockedWall = ParsedBoardConfig & { slug: string | null };

function sameGeometry(expected: ParsedBoardConfig, requested: ParsedBoardConfig): boolean {
  return (
    requested.boardType === expected.boardType &&
    requested.layoutId === expected.layoutId &&
    requested.sizeId === expected.sizeId &&
    requested.setIds === normaliseSetIds(expected.setIds)
  );
}

/**
 * A member may see only a positional projection of a named wall. Check that
 * geometry against the locked wall, then edit the session's own path. Never
 * adopt a slug, a layout, or trailing route segments from an angle request.
 */
export function sessionPathAtAngle(storedPath: string | null, requestedPath: string, wall: LockedWall | null): string {
  const current = parseSessionBoardPath(storedPath);
  const requested = parseSessionBoardPath(requestedPath);
  const geometry = current.slug ? wall : current.config;
  if (
    !storedPath ||
    !geometry ||
    (current.slug && current.slug !== wall?.slug) ||
    (requested.slug ? requested.slug !== current.slug : !requested.config || !sameGeometry(geometry, requested.config))
  ) {
    throw new GraphQLError('The session wall changed.', { extensions: { code: 'SESSION_BOARD_CHANGED' } });
  }
  const angle = requested.angle;
  if (angle === null || !boardAngleInputSchemaFor(geometry.boardType).safeParse(angle).success) {
    throw new GraphQLError('Invalid board angle.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  if (current.angle === angle) {
    return storedPath;
  }

  // Both route forms tolerate a locale and may omit the angle before a view.
  const segments = storedPath.split('/').filter(Boolean);
  const localeLength = /^[a-z]{2}$/.test(segments[0]) ? 1 : 0;
  const angleIndex = localeLength + (current.slug ? 2 : 4);
  const hasAngle = /^-?\d+$/.test(segments[angleIndex] ?? '');
  segments.splice(angleIndex, hasAngle ? 1 : 0, String(angle));
  return (storedPath.startsWith('/') ? '/' : '') + segments.join('/');
}
