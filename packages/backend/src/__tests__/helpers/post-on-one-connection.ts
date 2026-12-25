import { connect } from 'node:net';

type Posts = {
  port: number;
  path: string;
  bodies: string[];
  chunked: boolean;
  /** Text in the last answer. */
  until: string;
};

/**
 * Sends every body in a POST request of its own, all on one connection and all
 * of them whole before an answer is read. Resolves with everything that came
 * back; rejects when the server closes the connection first.
 */
export function postOnOneConnection({ port, path, bodies, chunked, until }: Posts): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let received = '';
    socket.on('error', reject);
    socket.on('close', () => reject(new Error(`The connection closed after: ${received.slice(0, 500)}`)));
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('utf8');
      if (received.includes(until)) {
        resolve(received);
        socket.destroy();
      }
    });
    for (const body of bodies) {
      const size = Buffer.byteLength(body);
      const length = chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${size}`;
      socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n${length}\r\n\r\n`);
      socket.write(chunked ? `${size.toString(16)}\r\n${body}\r\n0\r\n\r\n` : body);
    }
  });
}
