import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { postOnOneConnection } from '../../../__tests__/helpers/post-on-one-connection';
import { accountEmailEndpoints } from '../../../handlers/account-email';

const PATH = '/auth/account-email';
const LARGEST_COMMAND_BYTES = 8192;

const [, handleAccountEmail] = accountEmailEndpoints[0];
const server = createServer((request, response) => void handleAccountEmail(request, response));
let port = 0;

/** A command of exactly this many bytes. It is answered `disabled` once it has been read. */
const commandOfBytes = (bytes: number) => JSON.stringify({ action: 'confirm', token: 'a'.repeat(43) }).padEnd(bytes);

beforeAll(async () => {
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'legacy');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  ({ port } = server.address() as AddressInfo);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise((resolve) => server.close(resolve));
});

describe.each([false, true])('the size of an account email command (chunked: %j)', (chunked) => {
  async function statuses(...sizes: number[]) {
    const bodies = [...sizes, LARGEST_COMMAND_BYTES].map(commandOfBytes);
    const received = await postOnOneConnection({ port, path: PATH, bodies, chunked, until: '"disabled"' });
    return received.match(/(?<="status":")\w+/g);
  }

  it('reads a command at the limit', async () => {
    expect(await statuses()).toEqual(['disabled']);
  });

  it.each([LARGEST_COMMAND_BYTES + 1, 4 * 1024 * 1024])(
    'refuses %i bytes, takes in the rest and answers the next command',
    async (bytes) => {
      expect(await statuses(bytes)).toEqual(['invalid', 'disabled']);
    },
  );
});
