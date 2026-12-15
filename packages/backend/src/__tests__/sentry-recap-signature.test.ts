import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as Sentry from '@sentry/node';
import { redactOriginProof } from '@boardsesh/consent/origin-proof';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import { redactRecapSignatures, redactRecapSignaturesFromEvent } from '../lib/redact-recap-signature';

// 43 base64url characters, the shape `profile-recap-link.ts` mints.
const signature = 'Fixture_Recap_Signature-0123456789abcdefghi';

/** The same composition `packages/backend/src/instrument.ts` passes to all three hooks. */
function redactSentryPayload<TEvent>(event: TEvent): TEvent {
  return redactRecapSignaturesFromEvent(redactOriginProof(event));
}

describe('redactRecapSignatures', () => {
  it('replaces a raw or encoded sig value and nothing else', () => {
    expect(redactRecapSignatures(`/og/profile-recap?userId=u&month=2026-11&exp=1&sig=${signature}&v=2`)).toBe(
      '/og/profile-recap?userId=u&month=2026-11&exp=1&sig=[redacted]&v=2',
    );
    expect(redactRecapSignatures(`callbackUrl=%2Fprofile%2Fu%2Frecap%2F2026-11%3Fsig%3D${signature}`)).toBe(
      'callbackUrl=%2Fprofile%2Fu%2Frecap%2F2026-11%3Fsig%3D[redacted]',
    );
    expect(redactRecapSignatures('/og/profile?user_id=u')).toBe('/og/profile?user_id=u');
  });

  it('hands back the same object when nothing carries a signature', () => {
    const event = { request: { url: '/og/profile?user_id=u' } };
    expect(redactRecapSignaturesFromEvent(event)).toBe(event);
  });
});

describe('Sentry and the recap share signature', () => {
  afterAll(async () => {
    await Sentry.close(1000);
  });

  it('keeps sig out of transactions and error events for the recap routes', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    Sentry.init({
      dsn: 'https://public@o0.ingest.sentry.io/1',
      sendDefaultPii: false,
      tracesSampleRate: 1,
      integrations: [Sentry.requestDataIntegration({ include: { data: false } })],
      beforeSend: redactSentryPayload,
      beforeSendTransaction: redactSentryPayload,
      beforeSendSpan: redactSentryPayload,
      transport: () => ({
        send: async (envelope) => {
          for (const [, payload] of envelope[1] as unknown as Array<[unknown, Record<string, unknown>]>) {
            payloads.push(payload);
          }
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });

    const server = createServer((_request, response) => {
      Sentry.captureException(new Error('fixture failure'));
      response.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const query = `userId=u&month=2026-11&timeZone=UTC&exp=1&sig=${signature}`;
      for (const path of ['/og/profile-recap', '/og/profile-recap/summary']) {
        const response = await fetch(`http://127.0.0.1:${port}${path}?${query}`);
        await expect(response.text()).resolves.toBe('ok');
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      await Sentry.flush(2000);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    const serialized = JSON.stringify(payloads);
    // The URL was captured, so the redaction had something to do.
    expect(payloads.filter((payload) => payload.request).length).toBeGreaterThan(0);
    expect(serialized).toContain('sig=[redacted]');
    expect(serialized).not.toContain(signature);
  });
});
