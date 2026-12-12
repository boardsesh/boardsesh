/// <reference types="node" />

import { once } from 'node:events';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import { reserveLoopbackPort } from '../../packages/web/partner-oauth-e2e/port-reservation';

it('holds distinct service ports until each child needs its own port', async () => {
  const backend = await reserveLoopbackPort();
  const web = await reserveLoopbackPort();
  const children = [createServer(), createServer()];
  async function bind(index: number, port: number) {
    const server = children[index]!;
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  }
  try {
    expect(backend.port).not.toBe(web.port);
    await expect(bind(0, backend.port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await backend.release();
    await bind(0, backend.port);
    await expect(bind(1, web.port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await web.release();
    await bind(1, web.port);
    await Promise.all([backend.release(), web.release()]);
    expect(children.every((server) => server.listening)).toBe(true);
  } finally {
    await Promise.all([backend.release(), web.release()]);
    await Promise.all(children.map((server) => new Promise<void>((done) => server.close(() => done()))));
  }
});
