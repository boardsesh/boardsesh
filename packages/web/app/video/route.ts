import { NextResponse } from 'next/server';
import { APP_URL } from '@/app/lib/app-origin';

/**
 * `www.boardsesh.com/video?id=<uuid>` is the share link for one hosted climb
 * video. iPhones with the app open it there (universal links claim `/video`).
 * Everyone else lands here and goes on to the browser app.
 *
 * Locale-prefixed forms (`/es/video`) reach this handler through the
 * middleware's locale rewrite.
 *
 * Only a lower-case UUID `id` is forwarded. Nothing else from the request
 * reaches the target, so the redirect cannot be pointed anywhere else.
 */
export const dynamic = 'force-dynamic';

const LOWER_CASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function GET(request: Request): NextResponse {
  const videoId = new URL(request.url).searchParams.get('id');
  const target = videoId !== null && LOWER_CASE_UUID.test(videoId) ? `${APP_URL}/video?id=${videoId}` : `${APP_URL}/`;

  return new NextResponse(null, {
    status: 307,
    headers: {
      Location: target,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
