// A leaf of pure functions with no imports, so `instrument.ts` can load it
// before the OTel patching without pulling anything else in.
//
// The owner's recap share link (`/og/profile-recap`, `/og/profile-recap/summary`,
// epic #8682) opens a private profile's card for whoever holds it, for a day.
// Its `sig` rides in the query string, and Sentry copies request URLs into
// `request.url`, `request.query_string`, breadcrumbs, span names and span
// attributes. `sendDefaultPii: false` masks only parameters whose names look
// sensitive, and `sig` is not one of them. This takes the value out of
// everything the backend sends to Sentry, the way www's `share-capability.ts`
// does for `?invite=` and `?wall=`.

/**
 * A `sig=` pair, raw or percent-encoded inside another URL. The value runs to
 * the next separator; over-redacting a stray `sig` somewhere else is the safe
 * side. A backslash ends it too, so a pair inside an escaped JSON string never
 * eats the escape.
 */
const SIGNATURE_PAIR = /(sig(?:=|%(?:25)*3D))[^&#\s"'\\]*/gi;
const SIGNATURE_NAME = /sig(?:=|%(?:25)*3D)/i;

/** The text with every `sig` value replaced. */
export function redactRecapSignatures(text: string): string {
  return text.replace(SIGNATURE_PAIR, '$1[redacted]');
}

function isPlainContainer(value: object): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Rewrite every string under `node` in place. Only plain objects and arrays are
 * walked: an event's `sdkProcessingMetadata` holds Sentry scopes, class
 * instances with cycles, which Sentry never sends and a serializer would choke
 * on. `seen` stops a cycle among plain objects too.
 */
function redactInPlace(node: object, seen: WeakSet<object>): void {
  if (seen.has(node) || !isPlainContainer(node)) {
    return;
  }
  seen.add(node);
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (typeof value === 'string') {
      if (SIGNATURE_NAME.test(value)) {
        record[key] = redactRecapSignatures(value);
      }
    } else if (typeof value === 'object' && value !== null) {
      redactInPlace(value, seen);
    }
  }
}

/**
 * Sentry `beforeSend` / `beforeSendTransaction` / `beforeSendSpan` step. Edits
 * the event in place and hands it back, like `redactOriginProof`; an event that
 * never mentions `sig=` (nearly all of them) is left exactly as it was.
 */
export function redactRecapSignaturesFromEvent<TEvent>(event: TEvent): TEvent {
  if (typeof event === 'object' && event !== null) {
    redactInPlace(event, new WeakSet());
  }
  return event;
}
