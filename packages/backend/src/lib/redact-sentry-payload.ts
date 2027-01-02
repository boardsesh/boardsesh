// What `instrument.ts` passes to Sentry's `beforeSend*` hooks. Every import here is
// a leaf of pure functions, so loading it cannot defeat the OTel patching. Kept
// out of `instrument.ts` so tests can run the real thing without its `init`.
import { redactOriginProof } from '@boardsesh/consent/origin-proof';
import { redactQueryValuesFromEvent, type ErrorHint } from '@boardsesh/db/client/redact-query-values';
import { redactRecapSignaturesFromEvent } from './redact-recap-signature';
import { redactRedisSpansFromEvent } from './redact-redis-spans';

/** Origin proof, recap share signatures, query values and the arguments of Redis commands out of everything sent to Sentry. */
export function redactSentryPayload<TEvent>(event: TEvent, hint?: ErrorHint): TEvent {
  const withoutLinks = redactRecapSignaturesFromEvent(redactOriginProof(event));
  return redactQueryValuesFromEvent(redactRedisSpansFromEvent(withoutLinks), hint);
}
