import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type CDPSession, type Page, type Request as PlaywrightRequest } from '@playwright/test';

export const STARTUP_PROFILE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2,
  cpuSlowdown: 4,
  latencyMs: 150,
  downloadBitsPerSecond: 1_600_000,
  uploadBitsPerSecond: 750_000,
  observationMs: 15_000,
  batches: 2,
  trialsPerBatch: 5,
} as const;

type BrowserMetrics = {
  lcpMs: number | null;
  lcpElement: string | null;
  cls: number;
  longTasks: number[];
};
type ProfileWindow = Window & { __publicPageStartup?: BrowserMetrics };
type ScriptResource = {
  url: string;
  startTime: number;
  duration: number;
  encodedBodySize: number;
  decodedBodySize: number;
  transferSize: number;
};
type FixturePath = { kind: 'gym' | 'climb'; path: string; heading: string };
type Revision = { name: 'baseline' | 'candidate'; origin: string; sha: string };
type TrialResult = {
  revision: string;
  sha: string;
  route: FixturePath;
  batch: number;
  trial: number;
  lcpMs: number | null;
  lcpElement: string | null;
  cls: number;
  longTaskCount: number;
  longTaskTotalMs: number;
  longTaskMaxMs: number;
  encodedJavaScriptBytes: number;
  decodedJavaScriptBytes: number;
  transferredJavaScriptBytes: number;
  initialEncodedJavaScriptBytes: number;
  initialDecodedJavaScriptBytes: number;
  inlineJavaScriptBytes: number;
  scriptDurationMs: number;
  taskDurationMs: number;
  browserVersion: string;
};

type TrialValidity = {
  errors: readonly string[];
  pendingScriptUrls: readonly string[];
  readyState: string;
  documentCompleteMs: number;
  metrics?: BrowserMetrics;
  decodedJavaScriptBytes: number;
  initialDecodedJavaScriptBytes: number;
  heading?: string;
  expectedHeading: string;
};

/** Failed or unfinished scripts must never masquerade as successful byte savings. */
export function assertStartupTrial(trial: TrialValidity): void {
  if (trial.errors.length) {
    throw new Error(`Browser errors: ${trial.errors.join('; ')}`);
  }
  if (trial.pendingScriptUrls.length) {
    throw new Error('Script requests remain in flight at the 15-second cutoff; trial is invalid');
  }
  if (trial.readyState !== 'complete' || !Number.isFinite(trial.documentCompleteMs) || trial.documentCompleteMs <= 0) {
    throw new Error('Page did not finish loading within the fixed 15-second window; trial is invalid');
  }
  const lcpMs = trial.metrics?.lcpMs;
  if (
    lcpMs === undefined ||
    lcpMs === null ||
    !Number.isFinite(lcpMs) ||
    lcpMs < 0 ||
    !Number.isFinite(trial.decodedJavaScriptBytes) ||
    trial.decodedJavaScriptBytes <= 0 ||
    !Number.isFinite(trial.initialDecodedJavaScriptBytes) ||
    trial.initialDecodedJavaScriptBytes <= 0
  ) {
    throw new Error('Missing LCP or JavaScript measurements; trial is invalid');
  }
  if (!trial.heading || trial.heading !== trial.expectedHeading) {
    throw new Error('The measured page lost its server-rendered H1');
  }
}

export function initialScriptUrls(html: string, origin: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>/gi)].flatMap((match) => {
    const source = /\ssrc\s*=\s*["']([^"']+)["']/i.exec(match[1])?.[1];
    return source ? [new URL(source.replace(/&amp;/g, '&'), origin).href] : [];
  });
}

export function summarizeScripts(resources: readonly ScriptResource[]) {
  return resources.reduce(
    (totals, resource) => ({
      encodedJavaScriptBytes: totals.encodedJavaScriptBytes + resource.encodedBodySize,
      decodedJavaScriptBytes: totals.decodedJavaScriptBytes + resource.decodedBodySize,
      transferredJavaScriptBytes: totals.transferredJavaScriptBytes + resource.transferSize,
    }),
    { encodedJavaScriptBytes: 0, decodedJavaScriptBytes: 0, transferredJavaScriptBytes: 0 },
  );
}

export function median(measurements: readonly number[]): number {
  if (measurements.length === 0 || measurements.some((measurement) => !Number.isFinite(measurement))) {
    throw new Error('Median requires finite measurements');
  }
  const sorted = [...measurements].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Alternate which revision runs first to expose order and warming effects. */
export function trialSchedule(): Array<{ batch: number; trial: number; revision: Revision['name'] }> {
  return Array.from({ length: STARTUP_PROFILE.batches }, (_, batch) =>
    Array.from({ length: STARTUP_PROFILE.trialsPerBatch }, (_unused, trial) => {
      const names: Revision['name'][] =
        (batch + trial) % 2 === 0 ? ['baseline', 'candidate'] : ['candidate', 'baseline'];
      return names.map((revision) => ({ batch: batch + 1, trial: trial + 1, revision }));
    }).flat(),
  ).flat();
}

function textContent(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function readPage(origin: string, path: string) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new Error(`Fixture ${path} returned HTTP ${response.status}`);
  }
  const html = await response.text();
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  if (!heading) {
    throw new Error(`Fixture ${path} has no server-rendered H1`);
  }
  const finalUrl = new URL(response.url);
  if (finalUrl.origin !== origin) {
    throw new Error(`Fixture ${path} redirected outside the isolated origin`);
  }
  return { html, heading: textContent(heading), path: finalUrl.pathname + finalUrl.search };
}

async function discoverFixtures(origin: string, backendOrigin: string): Promise<FixturePath[]> {
  const response = await fetch(new URL('/graphql', backendOrigin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'query StartupGym { gymBySlug(slug: "public-page-startup-fixture") { slug isPublic boardCount } }',
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = (await response.json()) as {
    data?: { gymBySlug?: { slug?: string; isPublic?: boolean; boardCount?: number } };
    errors?: unknown;
  };
  const gym = payload.data?.gymBySlug;
  const gymSlug = gym?.slug;
  if (
    !response.ok ||
    payload.errors ||
    gymSlug !== 'public-page-startup-fixture' ||
    !gym?.isPublic ||
    !gym.boardCount
  ) {
    throw new Error('The deterministic startup gym and its public Kilter installation are missing');
  }
  const gymPage = await readPage(origin, `/gym/${encodeURIComponent(gymSlug)}`);
  const list = await readPage(origin, '/kilter/original/12x12-square/screw_bolt/40/list');
  const climbHref = /<a\b[^>]*\bhref="([^"]*\/view\/[^"?#]+)"/i.exec(list.html)?.[1];
  if (!climbHref || !climbHref.startsWith('/')) {
    throw new Error('Seeded Kilter list has no crawlable climb link');
  }
  const climb = await readPage(origin, climbHref.replace(/&amp;/g, '&'));
  return [
    { kind: 'gym', path: gymPage.path, heading: gymPage.heading },
    { kind: 'climb', path: climb.path, heading: climb.heading },
  ];
}

async function installObservers(page: Page) {
  await page.addInitScript(() => {
    const metrics: BrowserMetrics = { lcpMs: null, lcpElement: null, cls: 0, longTasks: [] };
    (window as ProfileWindow).__publicPageStartup = metrics;
    performance.setResourceTimingBufferSize(10_000);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const lcp = entry as PerformanceEntry & { element?: Element };
        metrics.lcpMs = entry.startTime;
        metrics.lcpElement = lcp.element?.outerHTML.slice(0, 1500) ?? null;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        metrics.longTasks.push(entry.duration);
      }
    }).observe({ type: 'longtask', buffered: true });
    let sessionStart = 0;
    let sessionLast = 0;
    let sessionScore = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (shift.hadRecentInput) {
          continue;
        }
        if (entry.startTime - sessionLast > 1000 || entry.startTime - sessionStart > 5000) {
          sessionStart = entry.startTime;
          sessionScore = 0;
        }
        sessionLast = entry.startTime;
        sessionScore += shift.value;
        metrics.cls = Math.max(metrics.cls, sessionScore);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

async function finishTrace(session: CDPSession, filename: string) {
  const finished = new Promise<{ stream: string }>((resolveTrace, rejectTrace) => {
    session.once('Tracing.tracingComplete', (payload) => {
      if (!payload.stream || payload.dataLossOccurred) {
        rejectTrace(new Error('CDP trace is missing or incomplete'));
      } else {
        resolveTrace({ stream: payload.stream });
      }
    });
  });
  await session.send('Tracing.end');
  const { stream } = await finished;
  let trace = '';
  while (true) {
    const part = await session.send('IO.read', { handle: stream });
    trace += part.base64Encoded ? Buffer.from(part.data, 'base64').toString('utf8') : part.data;
    if (part.eof) {
      break;
    }
  }
  await session.send('IO.close', { handle: stream });
  await writeFile(filename, trace);
}

export async function measureStartup(options: {
  baselineOrigin: string;
  candidateOrigin: string;
  backendOrigin: string;
  baselineSha: string;
  candidateSha: string;
  outputDirectory: string;
}) {
  const revisions: Revision[] = [
    { name: 'baseline', origin: options.baselineOrigin, sha: options.baselineSha },
    { name: 'candidate', origin: options.candidateOrigin, sha: options.candidateSha },
  ];
  // Deliberately refuse deployed hosts: this harness belongs to the isolated seeded stack.
  for (const origin of [...revisions.map((revision) => revision.origin), options.backendOrigin]) {
    const url = new URL(origin);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
      throw new Error('Startup measurement requires loopback origins');
    }
  }
  await mkdir(options.outputDirectory, { recursive: true });
  for (const revision of revisions) {
    const healthResponse = await fetch(new URL('/api/health', revision.origin), {
      signal: AbortSignal.timeout(15_000),
    });
    const health = (await healthResponse.json()) as { status?: string; release?: string };
    if (!healthResponse.ok || health.status !== 'ok' || health.release !== revision.sha) {
      throw new Error(`The ${revision.name} runtime does not report its exact built source revision`);
    }
    await writeFile(join(options.outputDirectory, `${revision.name}-health.json`), JSON.stringify(health, null, 2));
  }
  const fixtures = await discoverFixtures(options.candidateOrigin, options.backendOrigin);
  for (const revision of revisions) {
    for (const fixture of fixtures) {
      const rendered = await readPage(revision.origin, fixture.path);
      if (rendered.path !== fixture.path || rendered.heading !== fixture.heading) {
        throw new Error(`Revisions do not render the same ${fixture.kind} fixture`);
      }
    }
  }
  await writeFile(
    join(options.outputDirectory, 'protocol.json'),
    JSON.stringify({ profile: STARTUP_PROFILE, revisions, fixtures }, null, 2),
  );
  const browser = await chromium.launch();
  const chromeVersion = browser.version();
  const results: TrialResult[] = [];
  try {
    for (const scheduled of trialSchedule()) {
      const revision = revisions.find((candidate) => candidate.name === scheduled.revision)!;
      for (const fixture of fixtures) {
        const trialDirectory = join(
          options.outputDirectory,
          `${fixture.kind}-${revision.name}-${scheduled.batch}-${scheduled.trial}`,
        );
        await mkdir(trialDirectory, { recursive: true });
        const context = await browser.newContext({
          viewport: STARTUP_PROFILE.viewport,
          deviceScaleFactor: STARTUP_PROFILE.deviceScaleFactor,
          isMobile: true,
          hasTouch: true,
          serviceWorkers: 'block',
          userAgent: `Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Mobile Safari/537.36`,
        });
        try {
          const page = await context.newPage();
          const errors: string[] = [];
          const inFlightScripts = new Set<PlaywrightRequest>();
          page.on('pageerror', (error) => errors.push(error.message));
          page.on('request', (request) => {
            if (request.resourceType() === 'script') {
              inFlightScripts.add(request);
            }
          });
          page.on('requestfinished', (request) => inFlightScripts.delete(request));
          page.on('requestfailed', (request) => {
            inFlightScripts.delete(request);
            if (request.resourceType() === 'script') {
              errors.push(`Script request failed: ${request.url()} (${request.failure()?.errorText})`);
            }
          });
          page.on('response', (scriptResponse) => {
            if (scriptResponse.request().resourceType() === 'script' && scriptResponse.status() >= 400) {
              errors.push(`Script returned HTTP ${scriptResponse.status()}: ${scriptResponse.url()}`);
            }
          });
          await installObservers(page);
          const session = await context.newCDPSession(page);
          await session.send('Network.enable');
          await session.send('Network.setCacheDisabled', { cacheDisabled: true });
          await session.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: STARTUP_PROFILE.latencyMs,
            downloadThroughput: STARTUP_PROFILE.downloadBitsPerSecond / 8,
            uploadThroughput: STARTUP_PROFILE.uploadBitsPerSecond / 8,
            connectionType: 'cellular4g',
          });
          await session.send('Emulation.setCPUThrottlingRate', { rate: STARTUP_PROFILE.cpuSlowdown });
          await session.send('Performance.enable');
          await page.coverage.startJSCoverage({ resetOnNavigation: false });
          await session.send('Tracing.start', {
            transferMode: 'ReturnAsStream',
            categories: 'devtools.timeline,v8,blink.user_timing,loading,disabled-by-default-v8.compile',
          });
          const response = await page.goto(new URL(fixture.path, revision.origin).href, {
            waitUntil: 'commit',
            timeout: 60_000,
          });
          if (response?.status() !== 200) {
            throw new Error(`Trial returned HTTP ${response?.status()}`);
          }
          // A fixed window from navigation commit includes immediate asynchronous account code.
          // No scrolling, interaction, query prewarming or consent changes occur during a trial.
          await page.waitForTimeout(STARTUP_PROFILE.observationMs);
          const pendingScriptUrls = [...inFlightScripts].map((request) => request.url());
          const snapshot = await page.evaluate(() => ({
            metrics: (window as ProfileWindow).__publicPageStartup,
            resources: performance
              .getEntriesByType('resource')
              .filter((entry) => /\.m?js(?:[?#]|$)/i.test(entry.name))
              .map((entry) => {
                const resource = entry as PerformanceResourceTiming;
                return {
                  url: resource.name,
                  startTime: resource.startTime,
                  duration: resource.duration,
                  encodedBodySize: resource.encodedBodySize,
                  decodedBodySize: resource.decodedBodySize,
                  transferSize: resource.transferSize,
                };
              }),
            heading: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
            readyState: document.readyState,
            documentCompleteMs:
              performance
                .getEntriesByType('navigation')
                .map((entry) => (entry as PerformanceNavigationTiming).loadEventEnd)[0] ?? 0,
          }));
          const cpu = await session.send('Performance.getMetrics');
          const html = await response.text();
          const headingMarkup = /<h1\b[^>]*>[\s\S]*?<\/h1>/i.exec(html)?.[0] ?? '';
          const expectedHeading = await page.evaluate(
            (source) =>
              new DOMParser()
                .parseFromString(source, 'text/html')
                .querySelector('h1')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim() ?? '',
            headingMarkup,
          );
          const initialScripts = new Set(initialScriptUrls(html, revision.origin));
          const initialBytes = summarizeScripts(
            snapshot.resources.filter((resource) => initialScripts.has(resource.url)),
          );
          const inlineJavaScriptBytes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
            .filter((match) => !/\ssrc\s*=/i.test(match[1]))
            .reduce((total, match) => total + Buffer.byteLength(match[2]), 0);
          const coverage = await page.coverage.stopJSCoverage();
          await finishTrace(session, join(trialDirectory, 'trace.json'));
          await page.screenshot({ path: join(trialDirectory, 'viewport.png') });
          const scripts = coverage.map((entry) => ({
            ...entry,
            sha256: createHash('sha256')
              .update(entry.source ?? '')
              .digest('hex'),
          }));
          await writeFile(join(trialDirectory, 'coverage.json'), JSON.stringify(scripts));
          await writeFile(
            join(trialDirectory, 'network.json'),
            JSON.stringify(
              {
                ...snapshot,
                initialScripts: [...initialScripts],
                responseHeaders: response.headers(),
                pendingScriptUrls,
                errors,
              },
              null,
              2,
            ),
          );
          await writeFile(join(trialDirectory, 'document.html'), html);
          const metrics = snapshot.metrics;
          const bytes = summarizeScripts(snapshot.resources);
          // The HTML check above compares raw SSR copy. Browser text decodes HTML entities.
          assertStartupTrial({
            ...snapshot,
            ...bytes,
            initialDecodedJavaScriptBytes: initialBytes.decodedJavaScriptBytes,
            pendingScriptUrls,
            errors,
            expectedHeading,
          });
          if (!metrics) {
            throw new Error('Missing startup observer snapshot');
          }
          const metric = (name: string) => (cpu.metrics.find((entry) => entry.name === name)?.value ?? 0) * 1000;
          const result: TrialResult = {
            revision: revision.name,
            sha: revision.sha,
            route: fixture,
            batch: scheduled.batch,
            trial: scheduled.trial,
            lcpMs: metrics.lcpMs,
            lcpElement: metrics.lcpElement,
            cls: metrics.cls,
            longTaskCount: metrics.longTasks.length,
            longTaskTotalMs: metrics.longTasks.reduce((total, duration) => total + duration, 0),
            longTaskMaxMs: Math.max(0, ...metrics.longTasks),
            ...bytes,
            initialEncodedJavaScriptBytes: initialBytes.encodedJavaScriptBytes,
            initialDecodedJavaScriptBytes: initialBytes.decodedJavaScriptBytes,
            inlineJavaScriptBytes,
            scriptDurationMs: metric('ScriptDuration'),
            taskDurationMs: metric('TaskDuration'),
            browserVersion: browser.version(),
          };
          results.push(result);
          await writeFile(join(trialDirectory, 'metrics.json'), JSON.stringify(result, null, 2));
          console.log(JSON.stringify(result));
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  const summary = revisions.flatMap((revision) =>
    fixtures.map((fixture) => {
      const trials = results.filter(
        (result) => result.revision === revision.name && result.route.kind === fixture.kind,
      );
      return {
        revision: revision.name,
        route: fixture.kind,
        trials: trials.length,
        encodedJavaScriptBytes: median(trials.map((trial) => trial.encodedJavaScriptBytes)),
        decodedJavaScriptBytes: median(trials.map((trial) => trial.decodedJavaScriptBytes)),
        initialEncodedJavaScriptBytes: median(trials.map((trial) => trial.initialEncodedJavaScriptBytes)),
        initialDecodedJavaScriptBytes: median(trials.map((trial) => trial.initialDecodedJavaScriptBytes)),
        inlineJavaScriptBytes: median(trials.map((trial) => trial.inlineJavaScriptBytes)),
        lcpMs: median(trials.map((trial) => trial.lcpMs!)),
        longTaskTotalMs: median(trials.map((trial) => trial.longTaskTotalMs)),
        longTaskMaxMs: median(trials.map((trial) => trial.longTaskMaxMs)),
        scriptDurationMs: median(trials.map((trial) => trial.scriptDurationMs)),
        cls: median(trials.map((trial) => trial.cls)),
      };
    }),
  );
  const comparisons = fixtures.map((fixture) => {
    const baseline = summary.find((entry) => entry.route === fixture.kind && entry.revision === 'baseline')!;
    const candidate = summary.find((entry) => entry.route === fixture.kind && entry.revision === 'candidate')!;
    return {
      route: fixture.kind,
      initialJavaScriptReduced: candidate.initialDecodedJavaScriptBytes < baseline.initialDecodedJavaScriptBytes,
      startupJavaScriptReduced: candidate.decodedJavaScriptBytes < baseline.decodedJavaScriptBytes,
      longTaskWorkReduced: candidate.longTaskTotalMs < baseline.longTaskTotalMs,
    };
  });
  const accepted = comparisons.every(
    (comparison) =>
      comparison.initialJavaScriptReduced && comparison.startupJavaScriptReduced && comparison.longTaskWorkReduced,
  );
  await writeFile(
    join(options.outputDirectory, 'report.json'),
    JSON.stringify({ profile: STARTUP_PROFILE, summary, comparisons, accepted, results }, null, 2),
  );
  console.log(JSON.stringify({ summary, comparisons, accepted }, null, 2));
  if (!accepted) {
    throw new Error('Startup reduction acceptance was not met; inspect the saved paired measurements');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [baselineOrigin, candidateOrigin, backendOrigin, baselineSha, candidateSha, outputDirectory] =
    process.argv.slice(2);
  if (!baselineOrigin || !candidateOrigin || !backendOrigin || !baselineSha || !candidateSha || !outputDirectory) {
    throw new Error(
      'Usage: measure-public-page-startup.ts <baseline-origin> <candidate-origin> <backend-origin> <baseline-sha> <candidate-sha> <output-dir>',
    );
  }
  void measureStartup({
    baselineOrigin,
    candidateOrigin,
    backendOrigin,
    baselineSha,
    candidateSha,
    outputDirectory: resolve(outputDirectory),
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Startup measurement failed');
    process.exitCode = 1;
  });
}
