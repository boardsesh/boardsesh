// What `instrument.ts` passes to Sentry's `beforeSend*` hooks. Every import here is
// a leaf of pure functions, so loading it cannot defeat the OTel patching. Kept
// out of `instrument.ts` so tests can run the real thing without its `init`.
import { redactOriginProof } from '@boardsesh/consent/origin-proof';
import { redactQueryValuesFromEvent } from '@boardsesh/db/client/redact-query-values';
import { redactRecapSignaturesFromEvent } from './redact-recap-signature';

/** Origin proof, recap share signatures and query values out of everything sent to Sentry. */
export function redactSentryPayload<TEvent>(event: TEvent, hint?: { originalException?: unknown }): TEvent {
  return redactQueryValuesFromEvent(redactRecapSignaturesFromEvent(redactOriginProof(event)), hint);
}
