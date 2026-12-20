import { revalidateTag } from 'next/cache';
import { MARKETING_ROUTES, type DirectoryGroup } from '@/app/lib/marketing-page-cache';
import { purgeMarketingRoutes } from '@/app/lib/marketing-document-cache.server';

export const dynamic = 'force-dynamic';

function directoryGroup(group: unknown): group is DirectoryGroup {
  return group === 'gyms' || group === 'boards' || group === 'spraywalls';
}

/** The backend may invalidate public directories. CI may only submit known route tags. */
export async function POST(request: Request) {
  const auth = request.headers.get('authorization');
  const { REVALIDATE_SECRET, MARKETING_REVALIDATE_SECRET } = process.env;
  const backend = !!REVALIDATE_SECRET?.trim() && auth === `Bearer ${REVALIDATE_SECRET}`;
  const deployment = !!MARKETING_REVALIDATE_SECRET?.trim() && auth === `Bearer ${MARKETING_REVALIDATE_SECRET}`;
  if (!backend && !deployment) {
    return new Response(null, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return new Response(null, { status: 400 });
  }
  const group = 'group' in body ? body.group : undefined;
  const tags = 'tags' in body ? body.tags : undefined;
  let routes: typeof MARKETING_ROUTES;
  if (backend && directoryGroup(group) && tags === undefined) {
    routes = MARKETING_ROUTES.filter(
      (route) => route.group === group || (group === 'boards' && route.group === 'gyms'),
    );
  } else if (
    deployment &&
    group === undefined &&
    Array.isArray(tags) &&
    tags.length &&
    tags.length <= MARKETING_ROUTES.length
  ) {
    routes = MARKETING_ROUTES.filter((route) => tags.includes(route.tag));
    if (routes.length !== tags.length) {
      return new Response(null, { status: 400 });
    }
  } else {
    return new Response(null, { status: 400 });
  }
  // A linked spray wall can change a filtered gym search (e.g. two board
  // types), even though the public gym cards and fixed facets omit spray.
  if (routes.some((route) => route.group === 'gyms' || route.group === 'spraywalls')) {
    revalidateTag('gym-directory', { expire: 0 });
  }
  if (routes.some((route) => route.group === 'gyms')) {
    revalidateTag('gym-directory-facet-counts', { expire: 0 });
  }
  if (routes.some((route) => route.group === 'boards' || route.group === 'gyms')) {
    revalidateTag('server-feature-flag', { expire: 0 });
  }
  const success = await purgeMarketingRoutes(routes, directoryGroup(group) ? group : undefined);
  return new Response(null, { status: success ? 204 : 502 });
}
