import { carriesShareCapability, redactShareCapabilities } from '../share-capability';
import { scrubPasswordRecoveryEvent } from '@boardsesh/text-redaction';

/**
 * Sentry event processor: a share link's capability (a home board's `?invite=`
 * token, an unlisted Spraywall's `?wall=` uuid, a private climber's recap
 * `?sig=`) never reaches an error report, a transaction or a breadcrumb.
 *
 * The capability rides in a page URL (`/b/{slug}?invite=…`, `/b/{slug}/40/list?wall=…`)
 * and, encoded, in the sign-in page's `callbackUrl`, and Sentry copies URLs into
 * `request.url`, `request.query_string`, span attributes and navigation
 * breadcrumbs. `sendDefaultPii: false` masks only parameters whose NAMES look
 * sensitive, and none of these is one of them. One serialized pass covers every
 * place a URL can land; an event that never mentions one (nearly all of them)
 * comes back untouched.
 */
export function redactShareCapabilitiesFromEvent<TEvent>(event: TEvent): TEvent {
  const recoverySafe = scrubPasswordRecoveryEvent(event);
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(recoverySafe);
  } catch {
    // A cycle or a BigInt somewhere (an error event's `sdkProcessingMetadata`
    // holds Sentry scopes). Never send the event as it was: walk it instead.
    if (typeof recoverySafe === 'object' && recoverySafe !== null) {
      redactInPlace(recoverySafe, new WeakSet());
    }
    return recoverySafe;
  }
  if (!serialized || !carriesShareCapability(serialized)) {
    return recoverySafe;
  }
  return JSON.parse(redactShareCapabilities(serialized)) as TEvent;
}

function isPlainContainer(value: object): boolean {
  if (Array.isArray(value)) {
    return true;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Rewrite every capability-carrying string under `node`, in place. Only plain
 * objects and arrays are walked: class instances (Sentry scopes) are never sent,
 * and `seen` stops a cycle among plain objects.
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
      if (carriesShareCapability(value)) {
        record[key] = redactShareCapabilities(value);
      }
    } else if (typeof value === 'object' && value !== null) {
      redactInPlace(value, seen);
    }
  }
}
