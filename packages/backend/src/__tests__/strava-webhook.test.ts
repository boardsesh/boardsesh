import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, afterEach, it, expect, vi } from 'vite-plus/test';
const { select, enqueue } = vi.hoisted(() => ({ select: vi.fn(), enqueue: vi.fn() }));
vi.mock('../db/client', () => ({ db: { select } }));
vi.mock('../services/job-queue', () => ({ requireJobQueue: () => ({}) }));
vi.mock('../workers/jobs', () => ({ enqueueBackgroundJob: enqueue }));
import { handleStravaWebhook } from '../handlers/strava-webhook';
function response() {
  const writeHead = vi.fn();
  const end = vi.fn();
  return { writeHead, end, response: { writeHead, end } as unknown as ServerResponse };
}
function request(body: unknown, method = 'POST') {
  return Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method }) as unknown as IncomingMessage;
}
const event = {
  object_type: 'athlete',
  object_id: 101,
  owner_id: 101,
  subscription_id: 77,
  aspect_type: 'update',
  updates: { authorized: 'false' },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('STRAVA_WEBHOOK_VERIFY_TOKEN', 'verification-only');
  vi.stubEnv('STRAVA_WEBHOOK_SUBSCRIPTION_ID', '77');
  select.mockReturnValue({
    from: () => ({ where: async () => [{ id: 1n, connectionGeneration: '11111111-1111-4111-8111-111111111111' }] }),
  });
});
afterEach(() => vi.unstubAllEnvs());
it('verifies the subscription challenge using the configured token', async () => {
  const res = response();
  await handleStravaWebhook(
    request({}, 'GET'),
    res.response,
    new URL(
      'https://backend.test/integrations/strava/webhook?hub.mode=subscribe&hub.challenge=hello&hub.verify_token=verification-only',
    ),
  );
  expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': 'application/json' }));
  expect(JSON.parse(res.end.mock.calls[0][0])).toEqual({ 'hub.challenge': 'hello' });
});
it('rejects an invalid verification token', async () => {
  const res = response();
  await handleStravaWebhook(
    request({}, 'GET'),
    res.response,
    new URL('https://backend.test/?hub.mode=subscribe&hub.challenge=hello&hub.verify_token=wrong'),
  );
  expect(res.writeHead.mock.calls[0][0]).toBe(403);
});
it('rejects events for another subscription before querying credentials', async () => {
  const res = response();
  await handleStravaWebhook(request({ ...event, subscription_id: 99 }), res.response, new URL('https://backend.test/'));
  expect(res.writeHead.mock.calls[0][0]).toBe(403);
  expect(select).not.toHaveBeenCalled();
});
it('durably queues verification without trusting an unsigned event to disconnect anyone', async () => {
  const res = response();
  await handleStravaWebhook(request(event), res.response, new URL('https://backend.test/'));
  expect(enqueue).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    family: 'strava-revocation',
    payload: { credentialId: '1', connectionGeneration: '11111111-1111-4111-8111-111111111111' },
  });
  expect(res.writeHead.mock.calls[0][0]).toBe(200);
});
it('returns a retryable failure when durable enqueue fails', async () => {
  const res = response();
  enqueue.mockRejectedValueOnce(new Error('queue unavailable'));
  await handleStravaWebhook(request(event), res.response, new URL('https://backend.test/'));
  expect(res.writeHead.mock.calls[0][0]).toBe(503);
});
it('ignores activity events and mismatched athlete identities', async () => {
  for (const ignored of [
    { ...event, object_type: 'activity' },
    { ...event, owner_id: 202 },
  ]) {
    const res = response();
    await handleStravaWebhook(request(ignored), res.response, new URL('https://backend.test/'));
    expect(res.writeHead.mock.calls[0][0]).toBe(200);
  }
  expect(select).not.toHaveBeenCalled();
});
