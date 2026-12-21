import { extractUuidFromClimbSegment, parseClimbRoutePath } from './readable-url-utils';
import type { SHORT_LINK_PREFIXES } from './short-link-url';
export { parseShortLink, SHORT_LINK_HOST, SHORT_LINK_PREFIXES } from './short-link-url';

export type ShareTarget =
  | {
      kind: 'climb';
      boardName: string;
      layoutId: number;
      sizeId: number;
      setIds: string;
      angle: number;
      climbUuid: string;
    }
  | { kind: 'spray'; slug: string; angle: number; climbUuid: string; boardUuid?: string }
  | { kind: 'board'; slug: string; placeUuid?: string; angle?: number }
  | { kind: 'gym'; slug: string; placeUuid?: string }
  | { kind: 'playlist' | 'profile' | 'setter' | 'session'; id: string };

const prefixes = {
  climb: 'c',
  spray: 'c',
  playlist: 'p',
  profile: 'u',
  setter: 't',
  session: 's',
  gym: 'g',
  board: 'b',
} as const satisfies Record<ShareTarget['kind'], (typeof SHORT_LINK_PREFIXES)[number]>;

export function sharePrefix(target: ShareTarget): string {
  return prefixes[target.kind];
}

const placeSlug = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
const climbId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;
const validId = (id: number) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;

function parseEntity(route: string, segment: string): ShareTarget | null {
  if (route === 'setter') {
    try {
      const id = decodeURIComponent(segment);
      if (!id.trim() || id.length > 100 || id === '.' || id === '..' || /[\p{Cc}/\\?#]/u.test(id)) {
        return null;
      }
      return { kind: 'setter', id };
    } catch {
      return null;
    }
  }
  if (route === 'gym' && placeSlug.test(segment)) {
    return { kind: 'gym', slug: segment };
  }
  if (route === 'b' && placeSlug.test(segment)) {
    return { kind: 'board', slug: segment };
  }
  if (route === 'profile' && /^[A-Za-z0-9_-]{1,100}$/.test(segment)) {
    return { kind: 'profile', id: segment };
  }
  if (!/^[A-Za-z0-9-]{1,100}$/.test(segment)) {
    return null;
  }
  if (route === 'session') {
    return { kind: 'session', id: segment };
  }
  if (route === 'playlists') {
    return { kind: 'playlist', id: segment };
  }
  return null;
}

/**
 * Parse only shareable paths. In particular, don't strip the query from a
 * private invitation and turn the remainder into a public link. Visibility
 * and board configuration are checked by the server on both writes and reads.
 */
export function parseSharePath(path: string): ShareTarget | null {
  if (path.length > 2048 || !path.startsWith('/') || path.includes('//') || /[\p{Cc}\\?#]/u.test(path)) {
    return null;
  }
  const segments = path.slice(1).split('/');
  if (segments.length === 2) {
    return parseEntity(segments[0], segments[1]);
  }
  const [route, slug, angleSegment, surface, climbSegment] = segments;
  if (route === 'b') {
    if (!placeSlug.test(slug) || !/^-?\d{1,2}$/.test(angleSegment)) {
      return null;
    }
    const angle = Number(angleSegment);
    if (Math.abs(angle) > 90) {
      return null;
    }
    if (segments.length === 4 && surface === 'list') {
      return { kind: 'board', slug, angle };
    }
    if (segments.length !== 5 || surface !== 'view' || !/^[\w-]+$/.test(climbSegment)) {
      return null;
    }
    const climbUuid = extractUuidFromClimbSegment(climbSegment);
    return climbId.test(climbUuid) ? { kind: 'spray', slug, angle, climbUuid } : null;
  }

  if (segments.length !== 7 || segments[5] !== 'view' || !segments.every((segment) => /^[\w,-]+$/.test(segment))) {
    return null;
  }
  const climb = parseClimbRoutePath(path);
  if (!climb || climb.boardName === 'spray' || !climbId.test(climb.climbUuid) || Math.abs(climb.angle) > 90) {
    return null;
  }
  const { boardName, layoutId, sizeId, angle, climbUuid } = climb;
  const sets = climb.setIds.split(',').map(Number);
  if (
    !validId(layoutId) ||
    !validId(sizeId) ||
    sets.length > 32 ||
    !sets.every(validId) ||
    new Set(sets).size !== sets.length
  ) {
    return null;
  }
  return {
    kind: 'climb',
    boardName,
    layoutId,
    sizeId,
    angle,
    climbUuid,
    setIds: sets.sort((left, right) => left - right).join(','),
  };
}
