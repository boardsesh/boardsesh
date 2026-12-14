import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const RELAY = process.env.PLAYWRIGHT_CLIMB_STREAMING_RELAY ?? 'http://127.0.0.1:8081/__streaming';
const BROWSER_USER_AGENT = 'Mozilla/5.0 Chrome/145.0.0.0 Safari/537.36';

type RelayObservation = { armed: boolean; startedAt: number | null; releasedAt: number | null };
async function observation(): Promise<RelayObservation> {
  return (await fetch(RELAY)).json();
}
async function arm(): Promise<void> {
  expect((await fetch(RELAY, { method: 'POST' })).ok).toBe(true);
}

async function discoverClimb(page: Page, listPath: string): Promise<string | null> {
  const response = await page.goto(listPath, { waitUntil: 'domcontentloaded' });
  if (!response?.ok()) {
    return null;
  }
  return page.locator('main a[href*="/view/"]').first().getAttribute('href');
}

test('production HTTP streams the climb before delayed related content', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  test.skip(
    !process.env.PLAYWRIGHT_CLIMB_STREAMING_RELAY,
    'Requires the isolated production harness and its backend relay.',
  );
  const tuplePath = await discoverClimb(page, '/kilter/original/12x12-square/screw_bolt/40/list');
  expect(tuplePath, 'Seeded catalogue list must link a climb').toBeTruthy();
  const namedBoards: string[] = JSON.parse(await readFile(process.env.PLAYWRIGHT_CLIMB_STREAMING_BOARDS!, 'utf8'));
  let namedPath: string | null = null;
  for (const boardPath of namedBoards) {
    namedPath = await discoverClimb(page, boardPath);
    if (namedPath) {
      break;
    }
  }
  expect(namedPath, 'Seeded public board must link a named-board catalogue climb').toBeTruthy();

  const measurements = [];
  for (const [family, pathname] of [
    ['tuple', tuplePath!],
    ['named', namedPath!],
  ]) {
    // Warm dependencies before injecting delay, so the backend's existing 3s
    // deadline does not conflate a cold catalogue refresh with this boundary.
    await page.goto(pathname, { waitUntil: 'networkidle' });
    await arm();
    const startedAt = Date.now();
    const response = await fetch(new URL(pathname, baseURL), {
      headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept-Encoding': 'identity' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('private');
    const ttfbMs = Date.now() - startedAt;
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let firstMainMs: number | null = null;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) {
        break;
      }
      html += decoder.decode(chunk, { stream: true });
      if (
        firstMainMs === null &&
        /<h1\b/.test(html) &&
        html.includes('id="about-climb-heading"') &&
        /<dl\b/.test(html) &&
        /<img[^>]+fetchPriority="high"/i.test(html) &&
        /data-climb-section="beta"[^>]+aria-busy="true"/.test(html)
      ) {
        firstMainMs = Date.now() - startedAt;
        const pending = await observation();
        expect(pending.startedAt, 'The delayed related request must actually have started').not.toBeNull();
        expect(pending.releasedAt, 'Main HTML must arrive while the related response is held').toBeNull();
      }
    }
    expect(firstMainMs, 'The real response must contain the main shell before its supplements').not.toBeNull();
    expect((await observation()).releasedAt).not.toBeNull();
    expect(html).toMatch(/data-climb-section="beta"[^>]+aria-busy="false"/);
    expect(html).toMatch(/data-climb-section="similar"[^>]+aria-busy="false"/);
    expect(html).toMatch(/<a[^>]+href="[^"]*\/list/);
    await testInfo.attach(`${family}-stream.html`, { body: html, contentType: 'text/html' });

    // HTML-limited crawlers receive a completed document under Next's existing
    // policy. Check their head independently; do not infer streaming from it.
    const botResponse = await fetch(new URL(pathname, baseURL), {
      headers: { 'User-Agent': 'Twitterbot/1.0', 'Accept-Encoding': 'identity' },
    });
    expect(botResponse.status).toBe(200);
    const botHtml = await botResponse.text();
    const botHead = botHtml.split('</head>')[0];
    expect(botHead).toMatch(/<title>[^<]+<\/title>/);
    expect(botHead).toMatch(/<meta[^>]+name="description"[^>]+content="[^"]+"/);
    expect(botHead).toMatch(/<meta[^>]+property="og:title"/);
    expect(botHead).toMatch(/<meta[^>]+name="twitter:card"/);
    expect(botHead).toMatch(/<link[^>]+rel="canonical"[^>]+href="[^"]*\/view\/[^"]+"/);
    if (family === 'named') {
      expect(botHead).toMatch(/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/);
    }
    expect(botHtml).toMatch(/data-climb-section="beta"[^>]+aria-busy="false"/);
    expect(botHtml).toMatch(/data-climb-section="similar"[^>]+aria-busy="false"/);
    await testInfo.attach(`${family}-html-limited-bot.html`, { body: botHtml, contentType: 'text/html' });

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(() => {
        const lcpEntries: number[] = [];
        Object.assign(window, { __climbLcpEntries: lcpEntries });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            lcpEntries.push(entry.startTime);
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      });
      await arm();
      await page.goto(pathname, { waitUntil: 'commit' });
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('#about-climb-heading')).toBeVisible();
      await expect(page.locator('main dl').first()).toBeVisible();
      const boardImage = page.locator('main img[fetchpriority="high"]').first();
      await expect(boardImage).toBeVisible();
      const pendingShell = await observation();
      expect(pendingShell.startedAt, 'Related request must be in flight').not.toBeNull();
      expect(pendingShell.releasedAt, 'Main shell is visible while related is pending').toBeNull();
      await testInfo.attach(`${family}-${width}-loading.png`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      // Image transport/decode is independent of the supplementary read.
      // Require usable artwork for the completed screenshot, not within its 2s gate.
      await expect
        .poll(() => boardImage.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0))
        .toBe(true);
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
      await expect(page.locator('[data-climb-section="beta"][aria-busy="false"]')).toBeVisible();
      await expect(page.locator('[data-climb-section="similar"][aria-busy="false"]')).toBeVisible();
      await testInfo.attach(`${family}-${width}-complete.png`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      const browser = await page.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        const entries = (window as unknown as { __climbLcpEntries: number[] }).__climbLcpEntries;
        return { ttfbMs: navigation.responseStart - navigation.startTime, observedLcpMs: entries.at(-1) ?? null };
      });
      measurements.push({
        family,
        width,
        cacheState: 'warmed-server-fresh-navigation',
        samples: 1,
        http: { ttfbMs, firstMainMs },
        browser,
      });
    }
  }
  await testInfo.attach('streaming-measurements.json', {
    body: JSON.stringify(measurements, null, 2),
    contentType: 'application/json',
  });
});
