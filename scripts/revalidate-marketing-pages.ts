import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { MARKETING_ROUTES } from '../packages/web/app/lib/marketing-page-cache.ts';

const allowed = new Set(MARKETING_ROUTES.map(({ tag }) => tag));

/** The workflow output contains public registry tags, never URLs or secrets. */
export function readMarketingTags(serialized: string): string[] {
  const tags: unknown = JSON.parse(serialized);
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === 'string' && allowed.has(tag))) {
    throw new Error('Invalid marketing tag list');
  }
  return [...new Set<string>(tags)];
}

export async function revalidateMarketingPages(serialized: string, secret: string, fetchImpl: typeof fetch = fetch) {
  const tags = readMarketingTags(serialized);
  if (!tags.length) {
    return;
  }
  if (!secret) {
    throw new Error('Missing MARKETING_REVALIDATE_SECRET');
  }
  // Send only to the public production host. Never forward a bearer token on
  // redirects or include the request, response body or nested errors in logs.
  const result = await fetchImpl('https://www.boardsesh.com/api/internal/revalidate-marketing', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  await result.body?.cancel();
  if (result.status !== 204) {
    throw new Error('Marketing invalidation returned HTTP ' + result.status);
  }
  console.log('Purged marketing documents', tags.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const serialized = process.env.MARKETING_TAGS ?? '';
  const secret = process.env.MARKETING_REVALIDATE_SECRET ?? '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await revalidateMarketingPages(serialized, secret);
      break;
    } catch {
      if (attempt === 3) {
        throw new Error(
          'Marketing revalidation failed after three attempts. Check the web service and retry the deployment.',
        );
      }
      await pause(3000);
    }
  }
}
