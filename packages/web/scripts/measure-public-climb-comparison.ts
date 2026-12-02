/** Isolated CI only: paired production artifacts, one browser/process group at a time. */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, rm, writeFile, open } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { CONSENT_COOKIE_NAME, CONSENT_VERSION, serializeConsentCookieValue } from '@boardsesh/consent';

async function main() {
  const [baselineDirectory, candidateDirectory, baselineSha, candidateSha, output] = process.argv.slice(2);
  if (
    !process.env.CI ||
    process.argv.length !== 7 ||
    !baselineDirectory ||
    !candidateDirectory ||
    !output ||
    !/^[0-9a-f]{40}$/.test(baselineSha ?? '') ||
    !/^[0-9a-f]{40}$/.test(candidateSha ?? '') ||
    !process.env.PLAYWRIGHT_CLIMB_STREAMING_BOARDS
  ) {
    throw new Error(
      'Use the isolated CI harness with baseline/candidate directories, full SHAs, output path and named-board fixtures',
    );
  }
  if (!process.env.CI || !output || !process.env.PLAYWRIGHT_CLIMB_STREAMING_BOARDS) {
    throw new Error('Use the isolated CI public-page harness with complete artifact arguments');
  }
  if (new URL(process.env.DATABASE_URL ?? '').hostname !== '127.0.0.1') {
    throw new Error('Measurements require the owned loopback fixture database');
  }
  const baseURL = 'http://127.0.0.1:3000';
  const ownedProcesses = new Set<ChildProcess>();
  const samples: Record<string, unknown>[] = [];
  const artifacts = [
    { label: 'baseline', directory: baselineDirectory, sourceSha: baselineSha },
    { label: 'candidate', directory: candidateDirectory, sourceSha: candidateSha },
  ];
  for (const variable of ['DATABASE_URL', 'WEB_DATABASE_URL', 'READ_REPLICA_URL']) {
    const configured = process.env[variable];
    if (configured && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(configured).hostname))
      throw new Error(`${variable} must point to a loopback fixture`);
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must identify the isolated fixture');
  let stopping = false;
  const contextOptions = {
    viewport: { width: 390, height: 844 },
    storageState: {
      cookies: [
        {
          name: CONSENT_COOKIE_NAME,
          value: serializeConsentCookieValue({
            analytics: 'denied',
            version: CONSENT_VERSION,
            source: 'web',
            decidedAt: new Date().toISOString(),
          }),
          domain: '127.0.0.1',
          path: '/',
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: 'Lax' as const,
        },
      ],
      origins: [],
    },
  };
  const report = {
    status: 'in-progress',
    failure: null as string | null,
    protocol: {
      viewport: { width: 390, height: 844 },
      browser: 'Chromium ordinary browser UA',
      throttling: 'none',
      consent: 'fresh contexts seeded with the same denied-analytics consent policy as the browser gate',
      backendSourceSha: candidateSha,
      cold: 'empty owned Next runtime cache and restarted backend/web; database buffers remain warm; no Redis',
      warm: 'same server processes after five cold trials; fresh browser context for every sample',
      batches: 2,
      trialsPerCacheStatePerRoutePerBatch: 5,
      lcp: 'latest observed LCP two seconds after networkidle; CLS excludes recent input',
    },
    artifacts,
    browserVersion: '',
    samples,
  };
  async function persist() {
    await writeFile(output, JSON.stringify(report, null, 2));
  }
  async function start(
    command: string,
    args: string[],
    cwd: string,
    name: string,
    environment: Record<string, string>,
  ) {
    const log = await open(join(dirname(output), `${name}.log`), 'a');
    try {
      const child = spawn(command, args, {
        cwd,
        env: { ...process.env, ...environment },
        detached: true,
        stdio: ['ignore', log.fd, log.fd],
      });
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve());
        child.once('error', reject);
      });
      ownedProcesses.add(child);
      return child;
    } finally {
      await log.close();
    }
  }
  async function stopAll() {
    const children = [...ownedProcesses];
    await Promise.all(
      children.map(async (child) => {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
          ownedProcesses.delete(child);
          return;
        }
        let finish: () => void = () => {};
        const exited = new Promise<void>((resolve) => {
          finish = resolve;
          child.once('exit', () => resolve());
        });
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          finish();
        }
        let killFailure: unknown;
        const hardKill = setTimeout(() => {
          try {
            process.kill(-child.pid!, 'SIGKILL');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') killFailure = error;
            finish();
          }
        }, 10_000);
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            exited,
            new Promise<void>((_, reject) => {
              deadline = setTimeout(() => reject(new Error('Owned runtime did not exit after SIGKILL')), 15_000);
            }),
          ]);
          if (killFailure) throw killFailure;
          ownedProcesses.delete(child);
        } finally {
          clearTimeout(hardKill);
          clearTimeout(deadline);
        }
      }),
    );
  }
  async function ready(url: string) {
    for (let attempt = 0; attempt < 90; attempt++) {
      if ([...ownedProcesses].some((child) => child.exitCode !== null || child.signalCode !== null))
        throw new Error(`Runtime exited before ${url}; inspect comparison logs`);
      try {
        if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
      } catch {
        /* starting */
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`Runtime did not become ready: ${url}`);
  }
  async function startRuntime(directory: string, label: string, cold: boolean) {
    if (stopping) throw new Error('Comparison interrupted');
    await stopAll();
    if (cold) await rm(join(directory, '.next/cache'), { recursive: true, force: true });
    await start('vp', ['exec', 'tsx', 'src/index.ts'], join(process.cwd(), 'packages/backend'), `${label}-backend`, {
      PORT: '8080',
      BACKEND_INTERNAL_URL: 'http://127.0.0.1:8080/graphql',
    });
    await ready('http://127.0.0.1:8080/health');
    await start(process.execPath, ['server.js'], directory, `${label}-web`, {
      PORT: '3000',
      HOSTNAME: '127.0.0.1',
      NODE_ENV: 'production',
      BACKEND_INTERNAL_URL: 'http://127.0.0.1:8080/graphql',
    });
    await ready(`${baseURL}/docs`);
  }
  async function discover(browser: Browser): Promise<Record<string, string>> {
    const context = await browser.newContext(contextOptions);
    try {
      const page = await context.newPage();
      await page.goto(`${baseURL}/kilter/original/12x12-square/screw_bolt/40/list`);
      const tuple = await page.locator('main a[href*="/view/"]').first().getAttribute('href');
      const namedLists: string[] = JSON.parse(await readFile(process.env.PLAYWRIGHT_CLIMB_STREAMING_BOARDS!, 'utf8'));
      let named: string | null = null;
      for (const list of namedLists) {
        if (!(await page.goto(`${baseURL}${list}`))?.ok()) continue;
        named = await page.locator('main a[href*="/view/"]').first().getAttribute('href');
        if (named) break;
      }
      if (!tuple || !named) throw new Error('Both catalogue and named-board fixture climbs are required');
      return { tuple, named };
    } finally {
      await context.close();
    }
  }
  async function measure(browser: Browser, pathname: string) {
    if (stopping) throw new Error('Comparison interrupted');
    const context = await browser.newContext(contextOptions);
    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        const timing = {
          lcpElement: null as { tag: string; id: string; src: string | null } | null,
          firstMainMs: null as number | null,
          lcpMs: null as number | null,
          cls: 0,
        };
        Object.assign(window, { __climbComparison: timing });
        new MutationObserver(() => {
          if (
            timing.firstMainMs === null &&
            document.querySelector('main h1') &&
            document.querySelector('main dl') &&
            document.querySelector('main img[fetchpriority="high"]')
          )
            timing.firstMainMs = performance.now();
        }).observe(document, { childList: true, subtree: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            timing.lcpMs = entry.startTime;
            const element = (entry as PerformanceEntry & { element?: Element }).element;
            timing.lcpElement = element
              ? {
                  tag: element.tagName,
                  id: element.id,
                  src: element instanceof HTMLImageElement ? element.currentSrc : null,
                }
              : null;
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
            if (!shift.hadRecentInput) timing.cls += shift.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      const response = await page.goto(`${baseURL}${pathname}`, { waitUntil: 'networkidle' });
      if (response?.status() !== 200) throw new Error(`Measured route returned ${response?.status()}: ${pathname}`);
      await page.locator('main h1').waitFor();
      await page.waitForFunction(() =>
        [...document.querySelectorAll<HTMLImageElement>('main img[fetchpriority="high"]')].some(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      );
      await page.waitForTimeout(2000);
      const metrics = await page.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        return {
          ...(
            window as unknown as {
              __climbComparison: { firstMainMs: number | null; lcpMs: number | null; cls: number };
            }
          ).__climbComparison,
          ttfbMs: navigation.responseStart - navigation.startTime,
        };
      });
      if (metrics.firstMainMs === null || metrics.lcpMs === null)
        throw new Error('Missing main-content or LCP observation');
      return metrics;
    } finally {
      await context.close();
    }
  }
  await persist();
  const browser = await chromium.launch();
  report.browserVersion = browser.version();
  const interrupt = () => {
    stopping = true;
    report.status = 'interrupted';
    const signalDeadline = setTimeout(() => process.exit(130), 20_000);
    void (async () => {
      try {
        await persist();
      } finally {
        try {
          await stopAll();
        } finally {
          try {
            await browser.close();
          } finally {
            clearTimeout(signalDeadline);
            process.exit(130);
          }
        }
      }
    })();
  };
  process.once('SIGTERM', interrupt);
  process.once('SIGINT', interrupt);

  try {
    await startRuntime(candidateDirectory, 'discovery', true);
    const routes = await discover(browser);
    // Prime both selected paths once before cold-app-cache resets. PostgreSQL
    // buffers remain warm; process-local renderer caches reset with the backend.
    for (const pathname of Object.values(routes)) await measure(browser, pathname);
    await stopAll();
    for (const artifact of artifacts)
      Object.assign(artifact, { buildId: (await readFile(join(artifact.directory, '.next/BUILD_ID'), 'utf8')).trim() });
    for (let batch = 1; batch <= 2; batch++) {
      const orderedArtifacts = batch === 1 ? artifacts : [...artifacts].reverse();
      for (const artifact of orderedArtifacts) {
        for (const [family, pathname] of Object.entries(routes)) {
          for (const cacheState of ['cold-app-cache', 'warm-app-cache']) {
            for (let trial = 1; trial <= 5; trial++) {
              if (cacheState === 'cold-app-cache') await startRuntime(artifact.directory, artifact.label, true);
              const metrics = await measure(browser, pathname);
              samples.push({
                artifact: artifact.label,
                sourceSha: artifact.sourceSha,
                batch,
                family,
                pathname,
                cacheState,
                trial,
                ...metrics,
              });
              await persist();
            }
          }
        }
      }
      await stopAll();
    }
    report.status = 'complete';
  } catch (error) {
    report.status = stopping ? 'interrupted' : 'failed';
    report.failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    try {
      await persist();
    } finally {
      try {
        await browser.close();
      } finally {
        await stopAll();
        process.removeListener('SIGTERM', interrupt);
        process.removeListener('SIGINT', interrupt);
      }
    }
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
