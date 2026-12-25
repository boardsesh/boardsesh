import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as Sentry from '@sentry/node';
import { CLOUDFLARE_ORIGIN_PROOF_HEADER } from '@boardsesh/consent/origin-proof';
import { afterAll, describe, expect, it, vi } from 'vite-plus/test';
import { captureSentry } from './helpers/captured-sentry';

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initMock,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

const secret = 'fixture-password-value';
const originProof = 'fixture-origin-proof-secret-at-least-32-bytes';

describe('Sentry request bodies', () => {
  afterAll(async () => {
    await Sentry.close(1000);
  });

  it('keeps a POST body and origin proof out of transactions and error events', async () => {
    await import('../instrument');
    const payloads = await captureSentry(initMock.mock.calls[0][0] as Sentry.NodeOptions);

    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        Sentry.captureException(new Error('fixture failure'));
        response.end(body.length > 0 ? 'ok' : 'empty');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/auth/native/credentials`, {
        method: 'POST',
        headers: { [CLOUDFLARE_ORIGIN_PROOF_HEADER]: originProof },
        body: JSON.stringify({ password: secret }),
      });
      await expect(response.text()).resolves.toBe('ok');
      await new Promise((resolve) => setTimeout(resolve, 300));
      await Sentry.flush(2000);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    const requestEvents = payloads.filter((payload) => payload.request);
    expect(requestEvents.length).toBeGreaterThan(0);
    expect(JSON.stringify(payloads)).not.toContain(secret);
    expect(JSON.stringify(payloads)).not.toContain(originProof);
  });
});
