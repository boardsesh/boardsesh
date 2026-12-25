import { NextResponse } from 'next/server';
import { purgeEdgePrefixes } from '@/app/lib/cloudflare-tag-purge.server';

export const dynamic = 'force-dynamic';

const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET;
/** The public domain of the media bucket, in the same Cloudflare zone as this site. */
const MEDIA_HOST = 'media.boardsesh.com';
/** Cloudflare takes 100 prefixes per request; an account has 28 possible files. */
const MAX_KEYS = 100;
/** One file of one account. Only pictures: this route must not clear anything else. */
const AVATAR_KEY = /^avatars\/[\w-]+\.[\w@.-]+$/;

/**
 * The backend calls this once it has deleted the picture of a deleted account
 * (packages/backend/src/services/account-picture-removal.ts). The files are
 * cached for up to a year under any `?v=`, so each is purged by prefix.
 *
 * Auth: bearer token equal to REVALIDATE_SECRET, as for the other cache routes.
 */
export async function POST(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!REVALIDATE_SECRET || authHeader !== `Bearer ${REVALIDATE_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { keys?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const keys = body?.keys;
  if (
    !Array.isArray(keys) ||
    keys.length === 0 ||
    keys.length > MAX_KEYS ||
    !keys.every((key): key is string => typeof key === 'string' && AVATAR_KEY.test(key))
  ) {
    return NextResponse.json({ error: 'keys must list 1 to 100 avatar files' }, { status: 400 });
  }

  if (!(await purgeEdgePrefixes(keys.map((key) => `${MEDIA_HOST}/${key}`)))) {
    return NextResponse.json({ error: 'Avatar cache purge failed' }, { status: 502 });
  }
  return new NextResponse(null, { status: 204 });
}
