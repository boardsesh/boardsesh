/**
 * The lines of code Sentry shows around a frame, with the options `instrument.ts`
 * passes and the installed SDK.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Sentry from '@sentry/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initMock,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

type SentFrame = { filename: string; function?: string; lineno?: number; colno?: number; context_line?: string };
type SentEvent = { exception?: { values: Array<{ stacktrace?: { frames: SentFrame[] } }> } };

describe('the lines Sentry shows around a frame', () => {
  const folder = mkdtempSync(join(tmpdir(), 'source-lines-'));
  const sent: SentEvent[] = [];

  beforeAll(async () => {
    await import('../instrument');
    const [options] = initMock.mock.calls[0] as [Sentry.NodeOptions];
    const { init } = await vi.importActual<typeof import('@sentry/node')>('@sentry/node');
    init({
      ...options,
      dsn: 'https://public@o0.ingest.sentry.io/1',
      enabled: true,
      transport: () => ({
        send: async (envelope) => {
          sent.push(...(envelope[1] as unknown as Array<[unknown, SentEvent]>).map(([, payload]) => payload));
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
  });

  beforeEach(() => {
    sent.length = 0;
  });

  afterAll(async () => {
    await Sentry.close(1000);
    rmSync(folder, { recursive: true });
  });

  async function framesOf(error: Error): Promise<SentFrame[]> {
    Sentry.captureException(error);
    await Sentry.flush(2000);
    return sent
      .flatMap(({ exception }) => exception?.values ?? [])
      .flatMap(({ stacktrace }) => stacktrace?.frames ?? []);
  }

  it.each(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'])('come from a .%s file', async (extension) => {
    const file = join(folder, `climb.${extension}`);
    writeFileSync(file, 'const top = 1;\nthrow new Error(top);\n');
    const error = new Error('Fell');
    error.stack = `Error: Fell\n    at climb (${file}:2:7)`;
    expect(await framesOf(error)).toEqual([
      expect.objectContaining({ filename: file, lineno: 2, colno: 7, context_line: 'throw new Error(top);' }),
    ]);
  });

  it.each(['notes.txt', '.env', 'climb.ts.bak', 'ts', 'data.json'])(
    'do not come from %s, and its frame stays',
    async (name) => {
      const file = join(folder, name);
      writeFileSync(file, 'one\ntwo\n');
      const error = new Error('Fell');
      error.stack = `Error: Fell\n    at climb (${file}:2:7)\n    at top (node:internal/wall:3:4)`;
      const frames = await framesOf(error);
      expect(frames).toEqual([
        expect.objectContaining({ filename: 'node:internal/wall', function: 'top', lineno: 3, colno: 4 }),
        expect.objectContaining({ filename: file, function: 'climb', lineno: 2, colno: 7 }),
      ]);
      expect(frames.map(({ context_line }) => context_line)).toEqual([undefined, undefined]);
    },
  );

  it('are there for an error of our own', async () => {
    const frames = await framesOf(new Error('Fell'));
    expect(frames.at(-1)?.context_line).toContain("new Error('Fell')");
  });
});
