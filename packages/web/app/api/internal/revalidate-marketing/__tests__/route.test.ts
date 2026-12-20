// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { POST } from '../route';
import { MARKETING_ROUTES } from '@/app/lib/marketing-page-cache';

const { nextTag, purge } = vi.hoisted(() => ({ nextTag: vi.fn(), purge: vi.fn() }));
vi.mock('next/cache', () => ({ revalidateTag: nextTag }));
vi.mock('@/app/lib/cloudflare-tag-purge.server', () => ({ purgeEdgeTags: purge }));
beforeEach(() => {
  vi.stubEnv('REVALIDATE_SECRET', 'backend');
  vi.stubEnv('MARKETING_REVALIDATE_SECRET', 'ci');
  purge.mockResolvedValue(true);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
async function submit(body: unknown, secret = 'backend') {
  return (
    await POST(
      new Request('https://www.boardsesh.com/api/internal/revalidate-marketing', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret },
        body: JSON.stringify(body),
      }),
    )
  ).status;
}
it('restricts each caller to its own scope and refuses arbitrary Cloudflare tags', async () => {
  expect(await submit({ group: 'gyms' }, 'other')).toBe(401);
  expect(await submit({ group: 'gyms' }, 'ci')).toBe(400);
  expect(await submit({ tags: ['marketing-fr-home'] })).toBe(400);
  expect(await submit({ tags: ['climb-abc'] }, 'ci')).toBe(400);
  expect(await submit({ tags: ['marketing-en-US-developers-gym-mcp'] }, 'ci')).toBe(400);
  expect(await submit({ group: 'unknown' })).toBe(400);
  expect(await submit(null)).toBe(400);
  expect(purge).not.toHaveBeenCalled();
  expect(nextTag).not.toHaveBeenCalled();
});
it('purges only a changed translation', async () => {
  expect(await submit({ tags: ['marketing-fr-about'] }, 'ci')).toBe(204);
  expect(purge).toHaveBeenCalledWith(['marketing-fr-about']);
  expect(nextTag).not.toHaveBeenCalled();
});
it('accepts the entire registry for a shared document change', async () => {
  const tags = MARKETING_ROUTES.map((route) => route.tag);
  expect(await submit({ tags }, 'ci')).toBe(204);
  expect(purge).toHaveBeenCalledWith(tags);
});
it('purges gym data and all localized gym facets', async () => {
  expect(await submit({ group: 'gyms' })).toBe(204);
  expect(nextTag).toHaveBeenCalledWith('gym-directory', { expire: 0 });
  expect(nextTag).toHaveBeenCalledWith('gym-directory-facet-counts', { expire: 0 });
  expect(purge).toHaveBeenCalledWith(['marketing-directory-gyms']);
});
it('expires board rollout decisions for both consumers', async () => {
  expect(await submit({ group: 'boards' })).toBe(204);
  expect(nextTag).toHaveBeenCalledWith('server-feature-flag', { expire: 0 });
  expect(purge).toHaveBeenCalledWith(['marketing-directory-boards', 'marketing-directory-gyms']);
});
it('expires filtered gym data and reports a failed spray purge to the backend', async () => {
  purge.mockResolvedValueOnce(false);
  expect(await submit({ group: 'spraywalls' })).toBe(502);
  expect(purge).toHaveBeenCalledWith(['marketing-directory-spraywalls']);
  expect(nextTag).toHaveBeenCalledExactlyOnceWith('gym-directory', { expire: 0 });
});
