import { createServer, request } from 'node:http';
import { pathToFileURL } from 'node:url';

// Test-process proxy only. Production never imports or starts this server.
export function createClimbStreamingRelay(upstream = 'http://127.0.0.1:8080') {
  let observation = { armed: false, startedAt: null, releasedAt: null };
  const server = createServer(async (incoming, outgoing) => {
    if (incoming.url === '/__streaming') {
      if (incoming.method === 'POST') {
        observation = { armed: true, startedAt: null, releasedAt: null };
      }
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify(observation));
      return;
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of incoming) {
      bytes += chunk.length;
      if (bytes > 1_000_000) {
        outgoing.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const shouldHold = observation.armed && body.toString().includes('publicClimbRelatedContent');
    const current = observation;
    if (shouldHold) {
      current.armed = false;
      current.startedAt = Date.now();
    }
    const forwarded = request(
      new URL(incoming.url, upstream),
      {
        method: incoming.method,
        headers: { ...incoming.headers, host: new URL(upstream).host },
      },
      (response) => {
        if (!shouldHold) {
          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
          return;
        }
        const responseChunks = [];
        response.on('data', (chunk) => responseChunks.push(chunk));
        response.on('end', () => {
          // Node timers run on a monotonic clock and Date.now() on the wall
          // clock, so one setTimeout can land a millisecond short of the
          // hold as Date.now() measures it (#8794). Re-arm until it has passed.
          let timer;
          const releaseWhenHeld = () => {
            const remaining = current.startedAt + 2000 - Date.now();
            if (remaining > 0) {
              timer = setTimeout(releaseWhenHeld, remaining);
              return;
            }
            current.releasedAt = Date.now();
            if (!outgoing.destroyed) {
              outgoing.writeHead(response.statusCode ?? 502, response.headers);
              outgoing.end(Buffer.concat(responseChunks));
            }
          };
          releaseWhenHeld();
          outgoing.on('close', () => clearTimeout(timer));
        });
      },
    );
    forwarded.on('error', () => {
      if (!outgoing.headersSent) {
        outgoing.writeHead(502);
      }
      outgoing.end();
    });
    incoming.on('aborted', () => forwarded.destroy());
    forwarded.end(body);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createClimbStreamingRelay().listen(8081, '127.0.0.1', () => console.info('Climb streaming test relay: 8081'));
}
