/**
 * Crawlers that collect pages to train AI models. They give nothing back: no
 * link, no citation, no visit. Blocked at every layer.
 *
 * Their search siblings (OAI-SearchBot, Claude-SearchBot, PerplexityBot,
 * Amzn-SearchBot) were on this list until 2026-11-24 and are now on
 * CRAWLER_ALLOW_TOKENS: they fetch a page to cite it, with a link, in an AI
 * answer, which is how the app comparison pages get found. Human-triggered
 * fetchers (ChatGPT-User and friends) were already allowed.
 */
export const AI_TRAINING_CRAWLER_TOKENS = [
  'gptbot',
  'claudebot',
  'amazonbot',
  'bytespider',
  'ccbot',
  'meta-externalagent',
] as const;

/**
 * Crawlers blocked on cost rather than on what they do with the content.
 *
 * Yandex was added to CRAWLER_ALLOW_TOKENS on 2026-09-07 (51a046118) without a
 * stated reason, bundled into the AI-crawler commit. Production HTTP logs four
 * days later made the case against it. In a 5-minute sample of boardsesh-web
 * (2026-09-10 14:25 UTC, n=501) YandexBot was 36% of all requests against 3.6%
 * for real browsers, and 171 of its 181 requests were climb-view pages — the
 * most expensive SSR path we have. It also averaged 510 ms per request against
 * Applebot's 222 ms, so it is the costliest crawler we carry per page fetched.
 *
 * Boardsesh is an English-language climbing site; Yandex sends back no
 * measurable traffic to set against that. The Cloudflare rate limit cannot
 * reach it either — the Free plan caps the period at 10 s and Yandex ran ~34
 * requests/min, nowhere near the 60-per-10 s threshold.
 *
 * Both tokens are needed: `yandexrenderresourcesbot` does not contain
 * `yandexbot` as a substring, and the renderer was 6% of the Yandex traffic in
 * the same sample.
 */
export const COST_BLOCKED_CRAWLER_TOKENS = [
  'yandexbot',
  'yandexrenderresourcesbot',
  // Lightpanda is a headless browser built for AI agents. It executes our
  // JavaScript, so it costs a page render on www AND the GraphQL and PostHog
  // calls that page makes on ws. Measured 2026-09-26 in Railway HTTP logs: 483
  // of 501 www requests in one 16-second window, and 218 of 501 on the backend.
  // No block list named it, and the default-deny below cannot see it either:
  // its UA is a bare `Lightpanda/1.0` with no generic signature, so it has to
  // be named.
  'lightpanda',
] as const;

/**
 * Every crawler we refuse, whatever the reason. This is the single list behind
 * all three enforcement points — the Cloudflare WAF block rule, `robots.ts`,
 * and the origin fallback in `middleware.ts` — so a token can never be blocked
 * at one layer and allowed at another.
 */
export const BLOCKED_CRAWLER_TOKENS = [...AI_TRAINING_CRAWLER_TOKENS, ...COST_BLOCKED_CRAWLER_TOKENS] as const;

/**
 * Search engines, share unfurlers and the operational agents we depend on.
 * Every agent here is exempt from the default-deny below, and at the edge the
 * Cloudflare allow rule skips the rest of the WAF ruleset for it on GET. Web and
 * Cloudflare import this one list, so the origin and the edge cannot disagree.
 *
 * Search engines and social unfurlers that must never be blocked. Brave runs its
 * OWN index (not a Bing/Google reseller), so losing it loses real coverage — it is
 * listed explicitly rather than assumed.
 *
 * Cloudflare's `cf.client.bot` "verified bot" signal is deliberately NOT used here:
 * AhrefsBot and SemrushBot are themselves verified bots, so that field is true for
 * precisely the crawlers CRAWLER_BLOCK_TOKENS exists to stop.
 */
export const CRAWLER_ALLOW_TOKENS = [
  'googlebot',
  'google-inspectiontool',
  'storebot-google',
  'google-pagerenderer',
  'bingbot',
  'bingpreview',
  'duckduckbot',
  'brave-search',
  'bravebot',
  'applebot',
  // Added 2026-09-11 with the climb-view challenge below. Both send people back
  // (Baidu 7, Qwant 1 over 30 days) and neither was on either list, so they
  // passed by default — which stopped working the moment an unlisted agent
  // started getting challenged.
  'baiduspider',
  'qwantify',
  // Added 2026-09-26 with the automation default-deny, which would otherwise
  // catch them on the `bot` signature. DuckDuckGo's favicon fetcher draws the
  // icon beside our results; DuckAssist answers from pages DuckDuckGo already
  // indexes; Kagi runs its own small index. AdsBot-Google checks landing pages
  // and msnbot-media is Bing's image crawler: neither is covered by `googlebot`
  // or `bingbot` as a substring.
  'duckduckgo-favicons-bot',
  'duckassistbot',
  'kagibot',
  'adsbot-google',
  'msnbot-media',
  // Share-card unfurlers. Blocking these breaks link previews, not crawling —
  // and so does CHALLENGING them, which is how climb previews broke on
  // 2026-09-11. None of these execute JavaScript, so a managed challenge is an
  // unconditional fail for every one of them. Extended the same day from the
  // original seven after Signal, Bluesky, Mastodon and Teams were all measured
  // getting `403 cf-mitigated: challenge` on a climb page.
  'twitterbot',
  'facebookexternalhit',
  'slackbot',
  'discordbot',
  'linkedinbot',
  'telegrambot',
  'whatsapp',
  'signalbot',
  'cardyb',
  'mastodon',
  'microsoftpreview',
  'skypeuripreview',
  'redditbot',
  'pinterest',
  'vkshare',
  'embedly',
  'iframely',
  'nuzzel',
  'quora link preview',
  // Also added with the default-deny. Snapchat's unfurler says `bot` in its UA
  // (`Snap URL Preview Service; bot; snapchat`), and climb pages get shared
  // there. AppleNewsBot builds Apple News and Messages previews; `applebot`
  // is not a substring of it.
  'snap url preview',
  'applenewsbot',
  // The Internet Archive. It reaches us and it loops, but it is low volume and
  // excluding it is a values call rather than a cost one (see
  // CRAWLER_BLOCK_TOKENS in infra/cloudflare/config.ts). It passed by default
  // until the default-deny, so it is named to keep it passing.
  'archive.org_bot',
  // Added 2026-09-26 with the automation default-deny. Each of these carries a
  // generic signature (`bot`, `curl/` …) and would be blocked without an entry.
  //
  // Operational: the Sentry uptime alarm (www `/`, `/api/health`, ws `/health`),
  // and the iOS and Android deep-link association fetches. The two smoke tests
  // send `boardsesh-production-smoke/1.0`, which carries no signature, but it
  // is listed so renaming it to something bot-like cannot silently break them.
  'sentryuptimebot',
  'aasa-bot',
  'googleassociationservice',
  'boardsesh-production-smoke',
  // Our own ESP32 board controller. Its thumbnail client
  // (embedded/libs/thumbnail-client) GETs www /api/internal/board-render with
  // the Arduino HTTPClient default UA, `ESP32HTTPClient`, which carries the
  // `httpclient` signature. Flashed devices cannot be patched from here.
  'esp32httpclient',
  // LZRvision, a laser projector that lights Boardsesh climbs on a spray wall
  // (docs/boards/wall-devices.md). Its Python client opens the ws /graphql socket, and
  // the upgrade is a GET, so the `python` signature refused it before the
  // backend saw its controller key: `Python/3.12 websockets/13.1` got a 403
  // from Cloudflare on 2026-11-03, where the same handshake with no UA got 101.
  'lzrvision-projector',
  // A person asked an assistant to open this page. These are fetches on a
  // human's behalf, not crawls, and the origin has let them through since the
  // AI-crawler block (see middleware.test.ts). ChatGPT-User carries
  // `openai.com/bot` in its UA, so it needs an entry now.
  'chatgpt-user',
  'claude-user',
  'perplexity-user',
  // AI search crawlers, moved off the block list on 2026-11-24 (owner
  // decision). They index pages so an AI answer can cite them with a link back:
  // the same trade a search engine makes. Their training siblings stay blocked
  // (AI_TRAINING_CRAWLER_TOKENS). Each carries the `bot` signature, so without
  // an entry the default-deny would still refuse them. None contains a blocked
  // token as a substring (`claude-searchbot` is not `claudebot`).
  'oai-searchbot',
  'claude-searchbot',
  'perplexitybot',
  'amzn-searchbot',
  // Not an agent: Cubot is an Android phone brand, and its model string
  // (`CUBOT P50`) lands in real browser and Dalvik UAs. Without this, the
  // `bot` signature would block climbers on those phones.
  'cubot',
] as const;

/**
 * Substrings only self-identified automation carries. Anything whose UA
 * matches one of these is blocked on GET unless it is on CRAWLER_ALLOW_TOKENS —
 * the allow-list model: a crawler has to be named to get in.
 *
 * This can only ever govern agents that SAY they are automated. Real climbers
 * arrive as `Mozilla/…`, and so do the UA-rotating scrapers, so browser strings
 * are never default-denied; that population is left to the /list + /setter/
 * challenge and the /view/ rate limit.
 *
 * Checked against 6,012 Railway HTTP log entries from 12 windows between
 * 2026-09-19 and 2026-09-26 (www and ws). Deliberately absent:
 * - `okhttp` — the Android app's HTTP client (572 requests in the sample).
 * - `node` — our own servers calling ws, e.g. the www share-card fetch of
 *   `/og/climb` (385 requests). Too short to match safely anyway.
 * - `cfnetwork`, `dalvik` — the iOS and Android app.
 * `python` covers python-requests, python-httpx, Python-urllib and aiohttp
 * (`Python/3.x aiohttp/…`); no browser string contains it.
 */
export const AUTOMATION_SIGNATURE_TOKENS = [
  'bot',
  'crawler',
  'spider',
  'scraper',
  'headless',
  'python',
  'go-http-client',
  'java/',
  'libwww',
  'wget/',
  'curl/',
  'scrapy',
  'httpclient',
] as const;

/**
 * The locale segments www serves pages under. Spelled out so this file keeps no
 * imports, because the Cloudflare apply script loads it directly. A test pins
 * the list to SUPPORTED_LOCALES.
 */
export const LOCALE_PATH_SEGMENTS = ['es', 'fr', 'de', 'it', 'zh-CN'] as const;

export function withLocaleForms(paths: readonly string[]): string[] {
  return paths.flatMap((path) => [path, ...LOCALE_PATH_SEGMENTS.map((localeSegment) => `/${localeSegment}${path}`)]);
}

/**
 * Paths the default-deny never touches, whatever the UA says.
 *
 * - Health endpoints are polled by our own CI with bare curl
 *   (`mobile-ota-production.yml` waits on ws `/health`,
 *   `railway-cost-monitor.yml` reads `/health/db`). They are cheap, and a 403
 *   there would stall an OTA publish rather than save a byte.
 * - `/robots.txt` stays readable so an unlisted bot can see the Disallow
 *   lines and stop on its own. A 403 there reads as "no restrictions" under
 *   RFC 9309. Named crawlers are still refused by the block rule.
 * - `/.well-known/` holds the app-site-association files the OS fetches. The
 *   fetchers are allow-listed too, but a renamed Apple or Google agent must not
 *   be able to break deep links.
 * - `/api/v1/` (www public read API), `/v1/` (partner API) and
 *   `/api/auth/oauth2/` (OAuth authorize, token and revoke) are programmatic
 *   surfaces: a script or a partner server calling them is the intended client,
 *   and will often send python-requests or Go-http-client.
 * - `/oauth/`, `/developers` (the overview page and everything under it) and
 *   `/auth/login` are the pages a partner's coding agent or browser test opens
 *   to connect an app. Those arrive as curl, python-requests or `HeadlessChrome`.
 *   The default-deny exists for crawl cost, and a sign-in or consent page is not
 *   where that cost is. www serves these pages under each locale prefix too, so
 *   they are exempt in every locale form.
 * - `/integrations/strava/webhook` (ws) is called by Strava's servers: a GET
 *   to confirm a webhook subscription, then event POSTs. Its user agent is not
 *   ours to choose, and a 403 there makes Strava refuse the subscription. The
 *   handler checks the verify token itself.
 */
export const AUTOMATION_DEFAULT_DENY_EXEMPT_PATHS: readonly string[] = [
  '/health',
  '/health/db',
  '/api/health',
  '/integrations/strava/webhook',
  '/robots.txt',
  ...withLocaleForms(['/llms.txt', '/developers']),
];
export const AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES: readonly string[] = [
  '/.well-known/',
  '/api/v1/',
  '/v1/',
  '/api/auth/oauth2/',
  ...withLocaleForms(['/oauth/', '/developers/', '/auth/login']),
];

/** AI search may index guides, but bulk entity crawls are a cost control (#8122, #9293). */
export const CLAUDE_SEARCH_CRAWLER_TOKEN = 'claude-searchbot';
export const PERPLEXITY_SEARCH_CRAWLER_TOKEN = 'perplexitybot';
export const RESTRICTED_SEARCH_CRAWLER_TOKENS = [CLAUDE_SEARCH_CRAWLER_TOKEN, PERPLEXITY_SEARCH_CRAWLER_TOKEN] as const;

// Keep this import-free: the Cloudflare apply tool loads this module directly.
// A fixture pins these roots to the supported board catalogue plus the short URL tree.
export const CLAUDE_SEARCH_BOARD_ROOTS = [
  'b',
  'kilter',
  'tension',
  'moonboard',
  'decoy',
  'touchstone',
  'grasshopper',
  'soill',
  'woods',
  'spray',
  'quantum',
] as const;
export const CLAUDE_SEARCH_BOARD_PATH_PREFIXES = withLocaleForms(CLAUDE_SEARCH_BOARD_ROOTS.map((root) => `/${root}/`));
export const CLAUDE_SEARCH_SETTER_PATHS = withLocaleForms(['/setter']);
export const CLAUDE_SEARCH_SETTER_PATH_PREFIXES = withLocaleForms(['/setter/']);
export const CLAUDE_SEARCH_RESTRICTED_PATH_SEGMENTS = ['/view/', '/list/'] as const;
export const CLAUDE_SEARCH_RESTRICTED_PATH_SUFFIXES = ['/list'] as const;

/** Perplexity's directory and singular gym-page crawl are cost-controlled (#9293). */
export const PERPLEXITY_SEARCH_RESTRICTED_PATHS = withLocaleForms(['/gyms']);
export const PERPLEXITY_SEARCH_RESTRICTED_PATH_PREFIXES = withLocaleForms(['/b/', '/gym/']);

/** RFC 9309 wildcards share the same route roots and segment boundaries as enforcement. */
export const CLAUDE_SEARCH_RESTRICTED_ROBOTS_PATHS = [
  ...CLAUDE_SEARCH_SETTER_PATHS.map((path) => `${path}$`),
  ...CLAUDE_SEARCH_SETTER_PATH_PREFIXES,
  ...CLAUDE_SEARCH_BOARD_PATH_PREFIXES.flatMap((prefix) => [
    ...CLAUDE_SEARCH_RESTRICTED_PATH_SEGMENTS.map((segment) => `${prefix}*${segment}*`),
    ...CLAUDE_SEARCH_RESTRICTED_PATH_SUFFIXES.map((suffix) => `${prefix}*${suffix}$`),
  ]),
];
export const PERPLEXITY_SEARCH_RESTRICTED_ROBOTS_PATHS = [
  ...PERPLEXITY_SEARCH_RESTRICTED_PATHS.map((path) => `${path}$`),
  ...PERPLEXITY_SEARCH_RESTRICTED_PATH_PREFIXES,
];

export function isClaudeSearchRestrictedPath(pathname: string): boolean {
  return (
    CLAUDE_SEARCH_SETTER_PATHS.includes(pathname) ||
    CLAUDE_SEARCH_SETTER_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    (CLAUDE_SEARCH_BOARD_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)) &&
      (CLAUDE_SEARCH_RESTRICTED_PATH_SEGMENTS.some((segment) => pathname.includes(segment)) ||
        CLAUDE_SEARCH_RESTRICTED_PATH_SUFFIXES.some((suffix) => pathname.endsWith(suffix))))
  );
}

export function isPerplexitySearchRestrictedPath(pathname: string): boolean {
  return (
    PERPLEXITY_SEARCH_RESTRICTED_PATHS.includes(pathname) ||
    PERPLEXITY_SEARCH_RESTRICTED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function includesAny(normalizedUserAgent: string, tokens: readonly string[]): boolean {
  return tokens.some((token) => normalizedUserAgent.includes(token));
}

function isDefaultDenyExemptPath(pathname: string): boolean {
  return (
    AUTOMATION_DEFAULT_DENY_EXEMPT_PATHS.includes(pathname) ||
    AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

/**
 * The origin's copy of the two Cloudflare block rules, for requests that reach
 * Railway without passing the edge (GPTBot did that through the Railway
 * hostname in September).
 *
 * 1. A named crawler (BLOCKED_CRAWLER_TOKENS) is blocked on every method.
 * 2. Claude-SearchBot and PerplexityBot are refused on GET of climb/list/setter paths.
 *    PerplexityBot is also refused on the repeatedly crawled gyms directory and
 *    short board tree.
 * 3. Any other self-identified automation is blocked on GET, off the exempt
 *    paths, unless CRAWLER_ALLOW_TOKENS names it. GET-only matches the edge
 *    rule, whose allow-rule `skip` is GET-only too.
 *
 * Pass `automationDefaultDeny: false` to apply rules 1 and 2 alone. The middleware
 * does that outside production (see `isOriginAutomationDefaultDenyEnabled`).
 */
export function isBlockedCrawler(
  userAgent: string | null,
  request: { method: string; pathname: string },
  { automationDefaultDeny = true }: { automationDefaultDeny?: boolean } = {},
): boolean {
  const normalizedUserAgent = userAgent?.toLowerCase() ?? '';
  if (includesAny(normalizedUserAgent, BLOCKED_CRAWLER_TOKENS)) {
    return true;
  }
  if (
    request.method === 'GET' &&
    ((includesAny(normalizedUserAgent, RESTRICTED_SEARCH_CRAWLER_TOKENS) &&
      isClaudeSearchRestrictedPath(request.pathname)) ||
      (normalizedUserAgent.includes(PERPLEXITY_SEARCH_CRAWLER_TOKEN) &&
        isPerplexitySearchRestrictedPath(request.pathname)))
  ) {
    return true;
  }
  if (!automationDefaultDeny) {
    return false;
  }
  if (request.method !== 'GET' || isDefaultDenyExemptPath(request.pathname)) {
    return false;
  }
  return (
    includesAny(normalizedUserAgent, AUTOMATION_SIGNATURE_TOKENS) &&
    !includesAny(normalizedUserAgent, CRAWLER_ALLOW_TOKENS)
  );
}

/**
 * Whether the origin applies rule 3 of `isBlockedCrawler` (the automation
 * default-deny). Named crawlers are refused in every environment regardless.
 *
 * The Cloudflare edge rule is the primary enforcement. The origin copy exists
 * only for requests that reach the Railway hostname directly, and that never
 * happens in dev or e2e — while those environments are full of legitimate
 * automation: Playwright's headless Chromium announces itself as
 * `HeadlessChrome`, and local scripts use curl. So the default-deny runs only
 * in a production build, and `BOARDSESH_E2E=1` turns it off for the CI e2e
 * shards, which serve a production build (`next start`) to Playwright.
 */
export function isOriginAutomationDefaultDenyEnabled(): boolean {
  return process.env.NODE_ENV === 'production' && process.env.BOARDSESH_E2E !== '1';
}
