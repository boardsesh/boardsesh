// @vitest-environment node
import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, it } from 'vite-plus/test';
import { createClimbStreamingRelay } from '../../e2e/helpers/climb-streaming-relay.mjs';

const servers = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
async function listen(server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

it('holds only the armed related response and forwards other requests unchanged', async () => {
  const origin = await listen(
    createServer(async (incoming, outgoing) => {
      const chunks = [];
      for await (const chunk of incoming) {
        chunks.push(chunk);
      }
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ path: incoming.url, request: Buffer.concat(chunks).toString() }));
    }),
  );
  const relay = await listen(createClimbStreamingRelay(origin));
  await fetch(`${relay}/__streaming`, { method: 'POST' });
  const ordinary = await fetch(`${relay}/graphql`, { method: 'POST', body: 'communityStats' });
  expect(await ordinary.json()).toEqual({ path: '/graphql', request: 'communityStats' });
  expect(await (await fetch(`${relay}/__streaming`)).json()).toEqual({
    armed: true,
    startedAt: null,
    releasedAt: null,
  });
  const held = fetch(`${relay}/graphql`, { method: 'POST', body: 'publicClimbRelatedContent' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const pending = await (await fetch(`${relay}/__streaming`)).json();
  expect(pending.armed).toBe(false);
  expect(pending.startedAt).toEqual(expect.any(Number));
  expect(pending.releasedAt).toBeNull();
  expect(await (await held).json()).toEqual({ path: '/graphql', request: 'publicClimbRelatedContent' });
  const completed = await (await fetch(`${relay}/__streaming`)).json();
  expect(completed.releasedAt - completed.startedAt).toBeGreaterThanOrEqual(2000);
  // One arm affects one read only. Following related reads are forwarded.
  const next = await fetch(`${relay}/graphql`, { method: 'POST', body: 'publicClimbRelatedContent' });
  expect(next.ok).toBe(true);
  expect(await (await fetch(`${relay}/__streaming`)).json()).toEqual(completed);
});
