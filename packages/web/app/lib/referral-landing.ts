import { NextResponse, type NextRequest } from 'next/server';
import { getPublicBackendHttpUrl } from './backend-url';
import { withoutCloudflareHeaders } from './cloudflare-request-headers';
import { REFERRAL_COOKIE, referralCookieDomain } from './referral-invitation';

/** Strip the invite before rendering the public, cacheable home page or loading analytics. */
export function referralLanding(request: NextRequest): NextResponse | null {
  const { nextUrl, headers } = request;
  // Serve long invitations through the same backend as bse.sh. Keep them
  // available across rollout changes, without forwarding Instagram parameters.
  if (nextUrl.pathname.startsWith('/r/')) {
    const name = /^\/r\/([a-zA-Z0-9]{1,32})$/.exec(nextUrl.pathname)?.[1];
    const response =
      name && (request.method === 'GET' || request.method === 'HEAD')
        ? NextResponse.rewrite(
            new URL('/share-links/r/' + name.toLowerCase(), getPublicBackendHttpUrl() ?? 'http://localhost:8080'),
            { request: { headers: withoutCloudflareHeaders(headers) } },
          )
        : new NextResponse(null, { status: 404 });
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, follow');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }
  if (request.method !== 'GET' || nextUrl.pathname !== '/' || !nextUrl.searchParams.has(REFERRAL_COOKIE)) {
    return null;
  }
  // Only an actual navigation should change the last detected referral.
  const destination = headers.get('sec-fetch-dest');
  if (
    (destination && destination !== 'document') ||
    headers.has('next-router-prefetch') ||
    headers.has('rsc') ||
    /prefetch/i.test(headers.get('purpose') ?? '') ||
    /prefetch/i.test(headers.get('sec-purpose') ?? '')
  ) {
    return null;
  }
  const clean = nextUrl.clone();
  const names = clean.searchParams.getAll(REFERRAL_COOKIE);
  clean.searchParams.delete(REFERRAL_COOKIE);
  const response = NextResponse.redirect(clean);
  response.headers.set('Referrer-Policy', 'no-referrer');
  if (names.length === 1 && /^[a-z0-9]{1,32}$/i.test(names[0])) {
    response.cookies.set(REFERRAL_COOKIE, names[0].toLowerCase(), {
      path: '/',
      sameSite: 'lax',
      maxAge: 86400,
      secure: nextUrl.protocol === 'https:',
      domain: referralCookieDomain(nextUrl.hostname, nextUrl.protocol),
    });
  }
  return response;
}
