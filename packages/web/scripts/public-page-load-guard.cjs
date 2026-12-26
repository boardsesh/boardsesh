const http = require('node:http');

// Shared across Next's instrumentation and RSC bundles. The context must never
// retain the request, response or React tree after a render.
const marketingCacheKey = Symbol.for('boardsesh.marketing-document-cache');
const climbCacheKey = Symbol.for('boardsesh.climb-document-cache');
const { syncBuiltinESMExports } = require('node:module');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const v8 = require('node:v8');

const INSTALLED = Symbol.for('boardsesh.public-page-load-guard');
const DEFAULT_MAX_CONCURRENCY = 16;
const DEFAULT_CRAWLER_CONCURRENCY = 8;
// Even at full crawler load, leave room for other pages and returning visitors.
const DEFAULT_ANONYMOUS_BOARD_CONCURRENCY = 6;
const DEFAULT_TIMEOUT_MS = 10_000;
const REPORT_INTERVAL_MS = 30_000;
const PRESSURE_ALERT_MS = 5 * 60_000;

function positiveInteger(raw, fallback, maximum) {
  if (!/^\d+$/.test(String(raw ?? ''))) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : fallback;
}

function isPublicCatalogueRequest(method, requestUrl) {
  return catalogueRoute(method, requestUrl) !== null;
}

/** Classify paths rather than headers: neither RSC nor a forged browser may bypass the budget. */
function catalogueRoute(method, requestUrl) {
  if (method !== 'GET' && method !== 'HEAD') {
    return null;
  }
  try {
    let pathname = new URL(requestUrl ?? '/', 'http://localhost').pathname;
    for (let decoding = 0; decoding <= 2; decoding += 1) {
      // Next matches dynamic segments before decoding their values. Preserve
      // that shape too: an encoded slash in a setter/climb name is still one leaf.
      const segments = catalogueSegments(pathname);
      if (segments[0] === 'b' && segments.length === 5 && segments[3] === 'view') {
        return 'board-climb';
      }
      if (matchesPublicCataloguePath(segments)) {
        return 'catalogue';
      }
      if (decoding === 2) {
        break;
      }
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) {
        break;
      }
      pathname = decoded;
    }
    return null;
  } catch {
    // Malformed paths do no expensive rendering, but must not evade the cap.
    return 'catalogue';
  }
}

function catalogueSegments(pathname) {
  const segments = pathname.toLowerCase().replaceAll('\\', '/').split('/').filter(Boolean);
  // Accept every locale-shaped prefix so a newly added locale inherits protection.
  if (/^[a-z]{2}(?:-[a-z]{2})?$/.test(segments[0] ?? '')) {
    segments.shift();
  }
  return segments;
}

function matchesPublicCataloguePath(segments) {
  const [family] = segments;
  if (
    ['api', 'auth', 'admin', 'settings', 'app', '_next', 'assets', 'images', 'icons', 'fonts', 'brand'].includes(family)
  ) {
    return false;
  }
  if (family === 'profile') {
    return segments.length === 2 || (segments.length === 3 && segments[2] === 'statistics');
  }
  if (['setter', 'gym'].includes(family)) {
    return segments.length === 2;
  }
  if (family === 'playlists') {
    return segments.length <= 2;
  }
  if (family === 'gyms') {
    return segments.length === 1 || (segments.length === 2 && ['kilter', 'moonboard', 'tension'].includes(segments[1]));
  }
  if (family === 'spraywalls' && segments.length === 2 && segments[1] === 'find') {
    return true;
  }
  if (family === 'b') {
    return segments.length === 2 || (segments.length === 4 && segments[3] === 'list');
  }
  return (segments.length === 6 && segments[5] === 'list') || (segments.length === 7 && segments[5] === 'view');
}

// The preload runs before authentication. A nonempty session cookie is only a
// scheduling hint. It never grants access or exempts a render from the global cap.
const SESSION_COOKIE =
  /(?:^|;)\s*(?:__Secure-)?(?:next-auth\.session-token(?:\.\d+)?|boardsesh\.(?:bridged_)?session_token)=[^;\s]+/;

// The standalone preload runs before Next and its TypeScript access policy.
// Only apply a tighter limit to declared indexers. User-Agent never grants access
// or extra capacity. Tests check this subset against CRAWLER_ALLOW_TOKENS.
const INDEXERS = Object.freeze([
  'googlebot',
  'storebot-google',
  'google-pagerenderer',
  'bingbot',
  'bingpreview',
  'duckduckbot',
  'brave-search',
  'bravebot',
  'applebot',
  'baiduspider',
  'qwantify',
  'duckduckgo-favicons-bot',
  'duckassistbot',
  'kagibot',
  'adsbot-google',
  'msnbot-media',
  'archive.org_bot',
  'oai-searchbot',
  'claude-searchbot',
  'perplexitybot',
  'amzn-searchbot',
]);

function isIndexer(userAgent) {
  if (!userAgent) {
    return false;
  }
  const normalized = userAgent.toLowerCase();
  return INDEXERS.some((token) => normalized.includes(token));
}

function sendRejection(response, status) {
  if (response.destroyed || response.writableEnded) {
    return;
  }
  if (response.headersSent) {
    response.destroy();
    return;
  }
  // Do not carry a middleware TTL, cookies, or a partial representation into this response.
  for (const header of response.getHeaderNames()) {
    response.removeHeader(header);
  }
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': '0',
    'Cache-Control': 'no-store',
    'CDN-Cache-Control': 'no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
    'Retry-After': status === 429 ? '10' : '5',
  });
  response.end();
}

function createPublicPageLoadGuard(options = {}) {
  const maximum =
    options.maxConcurrency ??
    positiveInteger(process.env.WEB_PUBLIC_RENDER_MAX_CONCURRENCY, DEFAULT_MAX_CONCURRENCY, 256);
  const crawlerMaximum = Math.min(
    maximum,
    options.maxCrawlerConcurrency ??
      positiveInteger(process.env.WEB_PUBLIC_CRAWLER_MAX_CONCURRENCY, DEFAULT_CRAWLER_CONCURRENCY, 256),
  );
  const anonymousBoardMaximum = Math.min(
    maximum,
    options.maxAnonymousBoardConcurrency ??
      positiveInteger(process.env.WEB_ANONYMOUS_BOARD_MAX_CONCURRENCY, DEFAULT_ANONYMOUS_BOARD_CONCURRENCY, 256),
  );
  const timeoutMs =
    options.timeoutMs ?? positiveInteger(process.env.WEB_PUBLIC_RENDER_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 60_000);
  const readHeap =
    options.readHeap ??
    (() => {
      const heap = v8.getHeapStatistics();
      return { used: heap.used_heap_size, limit: heap.heap_size_limit };
    });
  const now = options.now ?? Date.now;
  const log = options.log ?? ((metrics) => console.info('[PublicPageLoadGuard]', JSON.stringify(metrics)));
  const counters = {
    active: 0,
    peakActive: 0,
    activeCrawlers: 0,
    peakCrawlers: 0,
    crawlerRejected: 0,
    activeAnonymousBoards: 0,
    peakAnonymousBoards: 0,
    anonymousBoardRejected: 0,
    admitted: 0,
    completed: 0,
    capacity: 0,
    pressureRejected: 0,
    collectionRequests: 0,
    collectionErrors: 0,
    deadline: 0,
  };
  const collect = options.collect ?? global.gc;
  let lastCollection = -Infinity;
  let collecting = false;
  let pressure = false;
  let pressureSince = null;
  let pressureReporter;
  let alerted = false;
  let recovery = null;
  let lastActivity = 0;
  const loopDelay = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();

  function pressureState() {
    const heap = readHeap();
    const fraction = heap.limit > 0 ? heap.used / heap.limit : 0;
    if (!pressure && fraction >= 0.7) {
      pressure = true;
      pressureSince = now();
    } else if (pressure && fraction <= 0.6) {
      if (alerted) {
        // A request can observe recovery and a new episode between reports.
        // Keep only the aggregate and notify outside the request context.
        recovery = pressureMetrics(heap);
        alerted = false;
      }
      pressure = false;
      pressureSince = null;
    }
    return heap;
  }

  function pressureMetrics(heap) {
    return {
      heapUsedBytes: heap.used,
      heapLimitBytes: heap.limit,
      pressureMs: now() - pressureSince,
      pressureRejected: counters.pressureRejected,
      collectionRequests: counters.collectionRequests,
      collectionErrors: counters.collectionErrors,
    };
  }

  function notifyPressure(event, metrics) {
    try {
      pressureReporter(event, metrics);
    } catch {
      // Telemetry must never take down the server while it is already overloaded.
      console.warn('[PublicPageLoadGuard] Failed to report pressure event', event);
    }
  }

  // Refusing renders also removes the allocations that normally drive major GC.
  // Only the periodic reporter requests a collection. Never admit traffic on
  // elapsed time alone, even if the collection succeeds.
  async function requestCollection() {
    collecting = true;
    lastCollection = now();
    counters.collectionRequests += 1;
    try {
      await collect({ type: 'major', execution: 'async' });
    } catch {
      counters.collectionErrors += 1;
    } finally {
      collecting = false;
    }
  }

  function report() {
    const heap = pressureState();
    if (recovery) {
      notifyPressure('recovered', recovery);
      recovery = null;
    }
    if (pressureReporter && pressure && !alerted && now() - pressureSince >= PRESSURE_ALERT_MS) {
      alerted = true;
      notifyPressure('sustained', pressureMetrics(heap));
    }
    if (
      pressure &&
      typeof collect === 'function' &&
      !collecting &&
      now() - pressureSince >= REPORT_INTERVAL_MS &&
      now() - lastCollection >= 60_000
    ) {
      void requestCollection();
    }
    const activity =
      counters.admitted +
      counters.capacity +
      counters.pressureRejected +
      counters.crawlerRejected +
      counters.anonymousBoardRejected;
    if (activity !== lastActivity || counters.active > 0 || pressure) {
      log({
        ...counters,
        maximum,
        crawlerMaximum,
        anonymousBoardMaximum,
        heapUsedBytes: heap.used,
        heapLimitBytes: heap.limit,
        pressure,
        pressureMs: pressureSince === null ? 0 : now() - pressureSince,
        eventLoopP99Ms: Math.round(loopDelay.percentile(99) / 1e6),
      });
      lastActivity = activity;
    }
    loopDelay.reset();
  }

  const reportIntervalMs = options.reportIntervalMs ?? REPORT_INTERVAL_MS;
  const reporter = reportIntervalMs > 0 ? setInterval(report, reportIntervalMs) : null;
  reporter?.unref();

  function wrap(handler) {
    return function guardedRequestListener(request, response) {
      const marketing = http.ServerResponse[marketingCacheKey];
      const serve = () => Reflect.apply(handler, this, [request, response]);
      const render = () => (marketing ? marketing.run(request, serve) : serve());
      const route = catalogueRoute(request.method, request.url);
      if (!route) {
        return render();
      }
      pressureState();
      if (pressure || counters.active >= maximum) {
        if (pressure) {
          counters.pressureRejected += 1;
        } else {
          counters.capacity += 1;
        }
        sendRejection(response, 503);
        return;
      }
      const crawler = isIndexer(request.headers['user-agent']);
      if (crawler && counters.activeCrawlers >= crawlerMaximum) {
        counters.crawlerRejected += 1;
        sendRejection(response, 429);
        return;
      }
      const anonymousBoard = route === 'board-climb' && !SESSION_COOKIE.test(request.headers.cookie ?? '');
      if (anonymousBoard && counters.activeAnonymousBoards >= anonymousBoardMaximum) {
        counters.anonymousBoardRejected += 1;
        sendRejection(response, 429);
        return;
      }
      if (anonymousBoard) {
        counters.activeAnonymousBoards += 1;
        counters.peakAnonymousBoards = Math.max(counters.peakAnonymousBoards, counters.activeAnonymousBoards);
      }
      if (crawler) {
        counters.activeCrawlers += 1;
        counters.peakCrawlers = Math.max(counters.peakCrawlers, counters.activeCrawlers);
      }
      counters.active += 1;
      counters.admitted += 1;
      counters.peakActive = Math.max(counters.peakActive, counters.active);
      let responseEnded = response.destroyed || response.writableFinished;
      let handlerSettled = false;
      let released = false;
      let deadline;

      function release() {
        if (released || !handlerSettled || !responseEnded) {
          return;
        }
        released = true;
        counters.active -= 1;
        if (crawler) {
          counters.activeCrawlers -= 1;
        }
        if (anonymousBoard) {
          counters.activeAnonymousBoards -= 1;
        }
        counters.completed += 1;
      }

      function ended() {
        responseEnded = true;
        clearTimeout(deadline);
        response.removeListener('finish', ended);
        response.removeListener('close', ended);
        release();
      }

      response.once('finish', ended);
      response.once('close', ended);
      deadline = setTimeout(() => {
        counters.deadline += 1;
        sendRejection(response, 503);
      }, timeoutMs);
      deadline.unref();

      let handled;
      try {
        const context = http.ServerResponse[climbCacheKey];
        handled = context ? context.run(request, render) : render();
      } catch (error) {
        handlerSettled = true;
        sendRejection(response, 503);
        release();
        throw error;
      }
      return Promise.resolve(handled).finally(() => {
        handlerSettled = true;
        release();
      });
    };
  }

  return {
    wrap,
    report,
    setPressureReporter(reporter) {
      pressureReporter = reporter;
    },
    getStats: () => ({ ...counters, pressure }),
    close: () => {
      if (reporter) {
        clearInterval(reporter);
      }
      loopDelay.disable();
    },
  };
}

/** Install before Next creates its server, without replacing its router or shutdown handling. */
function installPublicPageLoadGuard() {
  if (http[INSTALLED]) {
    return http[INSTALLED];
  }
  const guard = createPublicPageLoadGuard();
  const originalCreateServer = http.createServer;
  http.createServer = function guardedCreateServer(...arguments_) {
    const last = arguments_.length - 1;
    if (typeof arguments_[last] === 'function') {
      arguments_[last] = guard.wrap(arguments_[last]);
    }
    return Reflect.apply(originalCreateServer, this, arguments_);
  };
  Object.defineProperty(http, INSTALLED, { value: guard });
  syncBuiltinESMExports();
  return guard;
}

module.exports = { createPublicPageLoadGuard, installPublicPageLoadGuard, isPublicCatalogueRequest, INDEXERS };
