import { parseDaily, type DailyTarget } from './preview-daily';
import { parseSharePath, type ShareTarget } from '@boardsesh/play-view/short-links';
import { parseProfileRecapRequest } from './profile-recap-request';
import type { ProfileRecapCardRequest } from './load-profile-recap';

export type PreviewTarget =
  | ShareTarget
  | DailyTarget
  | { kind: 'join'; id: string }
  | { kind: 'profile-recap'; request: ProfileRecapCardRequest };

// Never accept an origin, redirect, signature, invite token or wall capability.
export function parsePreviewPath(path: string): PreviewTarget | null {
  if (path.length > 2048 || /[\\#\p{Cc}]/u.test(path) || path.includes('//')) {
    return null;
  }
  const join = /^\/join\/([a-zA-Z0-9-]{1,100})$/.exec(path);
  if (join) {
    return { kind: 'join', id: join[1] };
  }
  if (/^\/session\/daily(?::|%3A)/i.test(path)) {
    return parseDaily(path.slice(9));
  }
  const recap = /^\/profile\/([\w-]{1,100})\/recap\/(\d{4}-\d\d)(?:\?([^?]+))?$/.exec(path);
  if (recap) {
    const query = new URLSearchParams(recap[3]);
    for (const key of query.keys()) {
      if (!['tz', 'board'].includes(key) || query.getAll(key).length !== 1) {
        return null;
      }
    }
    const params = new URLSearchParams({ timeZone: query.get('tz') ?? 'UTC', month: recap[2] });
    if (query.has('board')) {
      params.set('boardType', query.get('board')!);
    }
    const request = parseProfileRecapRequest(recap[1], params, Date.now());
    return request ? { kind: 'profile-recap', request } : null;
  }
  return parseSharePath(path.replace(/(\/-?\d{1,2})\/play\/(?=[\w-]+$)/, '$1/view/'));
}
