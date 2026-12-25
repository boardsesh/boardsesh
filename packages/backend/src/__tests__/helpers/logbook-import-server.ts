import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { handleAuroraImport } from '../../handlers/aurora-import';
import { handleMoonBoardImport } from '../../handlers/moonboard-import';

/**
 * The two logbook import endpoints on a real port. The test mocks
 * `../handlers/auth-admission`; here the bearer token is the climber's id.
 */
export async function serveLogbookImports() {
  const server = createServer((req, res) => {
    void (req.url === '/aurora' ? handleAuroraImport(req, res) : handleMoonBoardImport(req, res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    post: (path: string, body: unknown, climber = 'climber-1', headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${climber}`, 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
