/**
 * Pure telemetry redaction for legacy and versioned password-recovery and
 * email-verification capabilities, and for a partner app's signed OAuth request
 * on the www sign-in and consent pages (`/oauth/sign-in`, `/oauth/consent`).
 */
const RECOVERY_PATH =
  /(?:\/|%(?:25)*2f)(?:auth(?:\/|%(?:25)*2f)(?:reset-password|forgot-password|verify-email|confirm-email|account-email|confirm-first-password|first-password(?:\/|%(?:25)*2f)(?:context|request|read|submit|acknowledge|status|confirm|recover))|oauth(?:\/|%(?:25)*2f)(?:sign-in|consent))(?:(?:\/|%(?:25)*2f))?(?=\?|#|%(?:25)*(?:3f|23)|$)/i;
const RECOVERY_URL =
  /((?:\/|%(?:25)*2f)(?:auth(?:\/|%(?:25)*2f)(?:reset-password|forgot-password|verify-email|confirm-email|account-email|confirm-first-password|first-password(?:\/|%(?:25)*2f)(?:context|request|read|submit|acknowledge|status|confirm|recover))|oauth(?:\/|%(?:25)*2f)(?:sign-in|consent))(?:(?:\/|%(?:25)*2f))?)([?#]|%(?:25)*(?:3f|23))([^\s"'<>\\]*)/gi;
const VERSIONED_SECRET = /\b(?:pr|ev)\d+_[A-Za-z0-9_-]+/gi;
const REDACTED = '[redacted]';
const QUERY_FIELDS = new Set(['query_string', 'http.query', 'url.query', 'http.fragment', 'url.fragment']);
const RECOVERY_FIELDS = new Set([
  'token',
  'confirmationtoken',
  'email',
  'currentemail',
  'newemail',
  'pendingemail',
  'password',
  'confirmpassword',
  'recipient',
]);
/**
 * Body fields that are secrets wherever they appear. `oauth_query` is the consent pages' signed request;
 * `deviceToken` and its request header are the native sign-in device token (#7656).
 */
const SECRET_FIELD =
  /^(?:token|confirmationToken|password|confirmPassword|oauth_query|deviceToken|x-boardsesh-device-token)$/i;
const DEVICE_TOKEN_HEADER = 'x-boardsesh-device-token';
/** A header line or `name: value` pair naming the device-token header, in free text. */
const DEVICE_TOKEN_HEADER_ASSIGNMENT = /(x-boardsesh-device-token["']?\s*[:=]\s*["']?)[^\s;,"'<>\\]+/gi;
/** A `deviceToken` field left in free text (a logged or truncated JSON body). */
const DEVICE_TOKEN_FIELD_ASSIGNMENT = /(["']?deviceToken["']?\s*[:=]\s*["']?)[^\s;,"'<>\\]+/gi;
/** The v1 device token itself (`v1.<22>.<issued-at>.<43>`), wherever it appears. */
const DEVICE_TOKEN_TEXT = /\bv1\.[A-Za-z0-9_-]{22}\.[1-9]\d{0,11}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
/**
 * A signed link to a climb video (`infra/video/worker/grants.ts`): role, video, generation, expiry, signature.
 * Whoever has one can send a part of somebody's video, or watch it, until it runs out. A phone's network
 * breadcrumbs hold them whole. What is left still says which video and which request it was.
 */
const VIDEO_LINK_SIGNATURE = /(\/(?:play|source|output|part)\/[\w-]+\/[\w-]+\/\d{13}\/)[\w-]{32,}/g;
const CUSTODY_COOKIE_PREFIXES = [
  '__host-boardsesh.browser-renewal',
  '__host-boardsesh.expired-binding',
  '__host-boardsesh.password-signin',
  // The signed first-party browser session cookies (#7596), with and without
  // the `__Secure-` prefix. Names live in @boardsesh/auth-protocol/browser-session-cookie.
  '__secure-boardsesh.session_token',
  '__secure-boardsesh.bridged_session_token',
  'boardsesh.session_token',
  'boardsesh.bridged_session_token',
];
const CUSTODY_COOKIE_ASSIGNMENT =
  /(__Host-boardsesh\.(?:browser-renewal|expired-binding|password-signin)[^\s;=,"'<>\\]{0,160}\s*=\s*)[^\s;,"'<>\\]+/gi;
/** Also matches the `__Secure-` spelling, which ends in the same name. */
const SESSION_COOKIE_ASSIGNMENT = /(boardsesh\.(?:bridged_)?session_token\s*=\s*)[^\s;,"'<>\\]+/gi;

function decodedName(name: string): string {
  const characters: string[] = [];
  // Each input character is pushed once. Every reduction removes two entries,
  // including newly formed overlaps: total work is linear, without a depth cap.
  for (const character of name) {
    characters.push(character === '+' ? ' ' : character);
    while (characters.length >= 3) {
      const last = characters.length - 1;
      if (characters[last - 2] !== '%') {
        break;
      }
      const octet = characters[last - 1] + characters[last];
      if (!/^[\da-f]{2}$/i.test(octet)) {
        break;
      }
      characters.length -= 2;
      characters[characters.length - 1] = String.fromCharCode(Number.parseInt(octet, 16));
    }
  }
  return characters.join('').toLowerCase();
}

/** One classification policy for structured recovery request bodies. */
function isRecoveryField(name: string): boolean {
  return RECOVERY_FIELDS.has(decodedName(name));
}
function isRenewalCookieField(name: string): boolean {
  const decoded = decodedName(name);
  return CUSTODY_COOKIE_PREFIXES.some((prefix) => decoded.startsWith(prefix));
}
/** A `[name, value]` pair or `{ name, value }` record whose value is a secret: a custody cookie or the device-token header. */
function isSecretPairName(name: string): boolean {
  return isRenewalCookieField(name) || decodedName(name) === DEVICE_TOKEN_HEADER;
}

/**
 * A recognized recovery or verification URL loses its entire query/fragment,
 * including nested capabilities and attribution. Reserved prN_ and evN_
 * capabilities are also masked in free text, and so is the signature of a
 * climb video's link. URLs carrying none of these stay byte-for-byte unchanged.
 * No dynamic regex compilation, recursive interpretation or depth cap.
 */
export function redactPasswordRecoveryUrls(text: string): string {
  return text
    .replace(CUSTODY_COOKIE_ASSIGNMENT, (_match, prefix: string) => `${prefix}${REDACTED}`)
    .replace(SESSION_COOKIE_ASSIGNMENT, (_match, prefix: string) => `${prefix}${REDACTED}`)
    .replace(DEVICE_TOKEN_HEADER_ASSIGNMENT, (_match, prefix: string) => `${prefix}${REDACTED}`)
    .replace(DEVICE_TOKEN_FIELD_ASSIGNMENT, (_match, prefix: string) => `${prefix}${REDACTED}`)
    .replace(DEVICE_TOKEN_TEXT, REDACTED)
    .replace(VIDEO_LINK_SIGNATURE, (_match, path: string) => `${path}${REDACTED}`)
    .replace(RECOVERY_URL, (_match, path: string, marker: string) => `${path}${marker}${REDACTED}`)
    .replace(VERSIONED_SECRET, REDACTED);
}

function isPlainObject(input: object): input is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(input);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Covers SDK URL/referrer fields, breadcrumbs, spans and structured credential bodies.
 * Dates/classes remain intact. Clone changed events without retaining secret-bearing cycle edges.
 */
export function scrubPasswordRecoveryEvent<TEvent>(event: TEvent): TEvent {
  let changed = false;
  const copies = new WeakMap<object, unknown>();
  const sensitiveObjects = new WeakSet<object>();
  const queryObjects = new WeakSet<object>();
  const visitedContexts = new WeakMap<object, number>();
  const hasRecoveryUrl = (input: Record<string, unknown>) =>
    ['url', 'url.full', 'http.url'].some(
      (key) => typeof input[key] === 'string' && RECOVERY_PATH.test(input[key] as string),
    );
  const hasCredentials = (input: Record<string, unknown>) =>
    Object.hasOwn(input, 'password') ||
    Object.hasOwn(input, 'confirmPassword') ||
    (Object.hasOwn(input, 'token') && (Object.hasOwn(input, 'email') || Object.hasOwn(input, 'recipient')));
  // Discover all sensitive paths first: a shared object reached earlier through
  // ordinary metadata must not retain a secret when later reused as a body.
  function mark(input: unknown, inherited = false, query = false): void {
    if (typeof input !== 'object' || input === null || (!Array.isArray(input) && !isPlainObject(input))) {
      return;
    }
    const context = inherited || (!Array.isArray(input) && (hasRecoveryUrl(input) || hasCredentials(input)));
    const flags = (context ? 1 : 0) | (query ? 2 : 0);
    const previous = visitedContexts.get(input);
    if (previous !== undefined && (previous | flags) === previous) {
      return;
    }
    visitedContexts.set(input, (previous ?? 0) | flags);
    if (context) {
      sensitiveObjects.add(input);
    }
    if (query) {
      queryObjects.add(input);
    }
    for (const [key, item] of Object.entries(input)) {
      mark(item, context, query || (context && QUERY_FIELDS.has(key)));
    }
  }
  mark(event);
  function scrub(input: unknown, recoveryContext = false, queryContext = false): unknown {
    // Strongest discovered query context wins even for an earlier object alias.
    // SDK string/map/tuple representations all collapse to the same safe value.
    if (
      input !== null &&
      input !== undefined &&
      (queryContext || (typeof input === 'object' && queryObjects.has(input)))
    ) {
      if (input !== REDACTED) {
        changed = true;
      }
      return REDACTED;
    }
    if (typeof input === 'string') {
      let next = input;
      // Some SDKs retain a serialized request body or flags payload.
      // Parse before free-text replacement: replacing an unquoted null, number
      // or compound deviceToken would otherwise invalidate the JSON and skip
      // redaction of sibling credentials.
      if (/^\s*[[{]/.test(input)) {
        try {
          const parsed: unknown = JSON.parse(input);
          mark(parsed, recoveryContext);
          const scrubbed = scrub(parsed, recoveryContext);
          const serialized = JSON.stringify(scrubbed);
          if (serialized !== JSON.stringify(parsed)) {
            next = serialized;
          }
        } catch {
          // Non-JSON messages still receive whole recovery-URL scrubbing.
          next = redactPasswordRecoveryUrls(input);
        }
      } else {
        next = redactPasswordRecoveryUrls(input);
      }
      if (next !== input) {
        changed = true;
      }
      return next;
    }
    if (typeof input !== 'object' || input === null) {
      return input;
    }
    if (copies.has(input)) {
      return copies.get(input);
    }
    if (Array.isArray(input)) {
      const result: unknown[] = [];
      copies.set(input, result);
      const cookiePair = input.length === 2 && typeof input[0] === 'string' && isSecretPairName(input[0]);
      for (const [index, item] of input.entries()) {
        if (cookiePair && index === 1 && item !== null && item !== undefined) {
          result.push(REDACTED);
          if (item !== REDACTED) {
            changed = true;
          }
        } else {
          result.push(scrub(item, recoveryContext || sensitiveObjects.has(input)));
        }
      }
      return result;
    }
    if (!isPlainObject(input)) {
      return input;
    }
    const context = recoveryContext || sensitiveObjects.has(input) || hasRecoveryUrl(input);
    const result: Record<string, unknown> = Object.create(Object.getPrototypeOf(input)) as Record<string, unknown>;
    copies.set(input, result);
    for (const [key, item] of Object.entries(input)) {
      const namedCookie = typeof input.name === 'string' && isSecretPairName(input.name);
      const secretField =
        SECRET_FIELD.test(key) ||
        isRenewalCookieField(key) ||
        (namedCookie && ['value', 'content'].includes(decodedName(key))) ||
        (context && isRecoveryField(key));
      const next =
        secretField && item !== null && item !== undefined
          ? REDACTED
          : scrub(item, context, context && QUERY_FIELDS.has(key));
      const scrubbedKey = redactPasswordRecoveryUrls(key);
      if ((next !== item && secretField) || scrubbedKey !== key) {
        changed = true;
      }
      Object.defineProperty(result, scrubbedKey, { value: next, enumerable: true, writable: true, configurable: true });
    }
    return result;
  }
  const result = scrub(event);
  return (changed ? result : event) as TEvent;
}
