import type { IncomingMessage, ServerResponse } from 'node:http';

export type CapturedResponse = { status: number; headers: Record<string, string>; body: Buffer };

/** One request to a public file's handler, and all it answered. */
export function callPublicFile(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<CapturedResponse> {
  const captured: Record<string, string> = {};
  const chunks: Buffer[] = [];
  let status = 0;
  return new Promise((resolve, reject) => {
    const res = {
      setHeader: (name: string, value: string) => {
        captured[name] = value;
      },
      writeHead: (code: number, headerBag?: Record<string, string | number>) => {
        status = code;
        for (const [name, value] of Object.entries(headerBag ?? {})) {
          captured[name] = String(value);
        }
      },
      end: (chunk?: Buffer | string) => {
        if (chunk) {
          chunks.push(Buffer.from(chunk));
        }
        resolve({ status, headers: captured, body: Buffer.concat(chunks) });
      },
    } as unknown as ServerResponse;
    const req = { method, headers, socket: { remoteAddress: '10.0.0.1' } } as unknown as IncomingMessage;
    handler(req, res).catch(reject);
  });
}
