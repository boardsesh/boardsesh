import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect } from 'vite-plus/test';
import { handleOgProfileRecap } from '../../handlers/og-family';

// Calls into `/og/profile-recap` shared by the month and year route tests. The
// test files keep their own module mocks (renderer, reads, avatar fetch); this
// only drives the handler and reads its answer.

export const RECAP_NOT_FOUND_BODY = '{"error":"Not found"}';

export type MockRes = {
  statusCode: number;
  body: string | Buffer | undefined;
  headers: Record<string, unknown>;
  writeHead: (status: number, headers?: Record<string, unknown>) => void;
  end: (body?: string | Buffer) => void;
  setHeader: (name: string, value: unknown) => void;
};

function makeRes(): MockRes {
  return {
    statusCode: 0,
    body: undefined,
    headers: {},
    writeHead(status, headers) {
      this.statusCode = status;
      Object.assign(this.headers, headers ?? {});
    },
    end(body) {
      this.body = body;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
}

/** One GET of the card route with `query`, as an object or a raw query string. */
export async function requestProfileRecapCard(query: Record<string, string> | string): Promise<MockRes> {
  const res = makeRes();
  const search = typeof query === 'string' ? query : new URLSearchParams(query).toString();
  const req = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as IncomingMessage;
  await handleOgProfileRecap(
    req,
    res as unknown as ServerResponse,
    new URL(`http://localhost/og/profile-recap?${search}`),
  );
  return res;
}

/** Every 404 carries these headers and nothing else, so none says why it was refused. */
let notFoundHeaders: Record<string, unknown> | null = null;

/** The family's one 404, with the same headers as every other refusal in the file. */
export function expectRecapNotFound(res: MockRes): void {
  expect(res.statusCode).toBe(404);
  expect(res.body).toBe(RECAP_NOT_FOUND_BODY);
  expect(res.headers).toMatchObject({
    'Content-Type': 'application/json',
    'Content-Length': RECAP_NOT_FOUND_BODY.length,
    'Cache-Control': 'no-store',
  });
  notFoundHeaders ??= res.headers;
  expect(res.headers).toEqual(notFoundHeaders);
}
