import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { waitForBoardListReady } from './helpers/waits';

// Retired gym widgets must return ordinary 404s with the site's framing policy.
test.describe('site framing policy', () => {
  for (const path of [
    '/embed/board/00000000-0000-4000-8000-000000000000',
    '/embed/gym/00000000-0000-4000-8000-000000000001/leaderboard?period=day',
    '/EMBED/board/example',
    '/es/embed/board/example',
  ]) {
    test(`blocks third-party frames on ${path}`, async ({ request }) => {
      const response = await request.get(path, { maxRedirects: 0, timeout: 30_000 });
      expect(response.status()).toBe(404);
      expect(response.headers()['x-frame-options']).toBe('SAMEORIGIN');
      expect(response.headers()['content-security-policy'] ?? '').not.toContain('frame-ancestors *');
      expect(response.headers()['x-content-type-options']).toBe('nosniff');
      expect(response.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
    });
  }

  test('the home page rejects third-party frames', async ({ request }) => {
    const response = await request.get('/', { maxRedirects: 0, timeout: 30_000 });
    expect(response.status()).toBe(200);
    expect(response.headers()['x-frame-options']).toBe('SAMEORIGIN');
  });
});

// Exercise the load order that exhausted the backend pool in #4463 explicitly.
// Never encode it in the spec filename, since Playwright reshuffles shards.
const PREAMBLE_BOARD_PATH = '/kilter/original/12x12-square/screw_bolt/40';
/** 5× the SSR deadline — headroom for a loaded 2-core runner, not an oracle. */
const POST_PREAMBLE_BUDGET_MS = 15_000;

async function timedGet(
  request: APIRequestContext,
  path: string,
): Promise<{ response: APIResponse; elapsedMs: number }> {
  const startedAt = Date.now();
  const response = await request.get(path, { maxRedirects: 0, timeout: POST_PREAMBLE_BUDGET_MS });
  return { response, elapsedMs: Date.now() - startedAt };
}

test.describe.serial('raw kiosk requests survive a browser-driven preamble', () => {
  test('the kiosk still answers after front-door page loads', async ({ page, request }) => {
    // Twelve cold server renders before the kiosk request (ten concurrent `/`
    // plus the two page loads). On a 2-core runner that is comfortably past
    // the 60 s per-test default, and a timeout here would read as the stall
    // this guard exists to detect.
    test.setTimeout(180_000);

    // CONCURRENT home-page renders first. This is the load that caused the
    // stall, and the concurrency is the whole mechanism. `/` reads
    // `popularBoardConfigs` + `recentBetaLinks`, the two cold backend reads
    // that used to take one pool connection each. (`/` is the surface this
    // test drives, not the only reader: the sitemap's boards shard and the
    // climb shards issue the same `popularBoardConfigs` statement through
    // `getAllBoardConfigsOrThrow`, which is why that module carries its own
    // in-process TTL + single-flight — the prior art the backend fix copies.)
    // Neither read is deduped web-side: `unstable_cache` does not collapse
    // concurrent misses, and the 3 s deadline aborts each one before Next can
    // write the entry, so ten simultaneous renders are ten simultaneous
    // statements. Against the un-fixed backend that left its ten-connection
    // pool with nothing for anything else.
    //
    // Sequential `page.goto`s do NOT reproduce this (verified: a four-locale
    // sequential preamble stays green against the un-fixed backend), which is
    // why these are parallel raw requests rather than navigations.
    const HOME_RENDER_FANOUT = 10;
    await Promise.all(
      Array.from({ length: HOME_RENDER_FANOUT }, () => request.get('/', { timeout: POST_PREAMBLE_BUDGET_MS })),
    );

    // Then the preamble board-route-teardown.spec.ts drives: the SSR front
    // door, scrolled to the bottom so everything below the fold mounts, then a
    // climb view. Both read the database on the server.
    await page.goto(`${PREAMBLE_BOARD_PATH}/list`, { waitUntil: 'load' });
    await waitForBoardListReady(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

    const climbHref = await page.locator(`a[href*="${PREAMBLE_BOARD_PATH}/view/"]`).first().getAttribute('href');
    expect(climbHref).toBeTruthy();
    await page.goto(climbHref!, { waitUntil: 'load' });

    // A fresh UUID is a valid gym slug and forces a cold database read. A
    // healthy backend answers null (404). A starved pool hits the SSR deadline
    // and returns the retry screen (200), which a timer alone would miss.
    const kiosk = await timedGet(request, `/kiosk/${randomUUID()}`);
    expect(
      kiosk.response.status(),
      'the kiosk render degraded to the retry screen while the home-page herd was in flight (#4463 pool exhaustion)',
    ).toBe(404);
    expect(kiosk.response.headers()['x-frame-options']).toBe('SAMEORIGIN');
    expect(kiosk.elapsedMs).toBeLessThan(POST_PREAMBLE_BUDGET_MS);
  });
});
