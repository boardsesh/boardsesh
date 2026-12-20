import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';

export async function reserveLoopbackPort() {
  const server = createServer((socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port,
    async release() {
      if (server.listening) {
        await new Promise<void>((done) => server.close(() => done()));
      }
    },
  };
}
