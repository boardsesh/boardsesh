/**
 * The lines of code Sentry shows around a frame, with the options `instrument.ts`
 * passes and the installed SDK.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Sentry from '@sentry/node';
import { readOnlyCode } from '@boardsesh/db/client/source-lines';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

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

  it('come from the other files when one frame names a file there cannot be', async () => {
    const file = join(folder, 'whole.ts');
    writeFileSync(file, 'const top = 1;\nthrow new Error(top);\n');
    const error = new Error('Fell');
    error.stack = `Error: Fell\n    at climb (${file}:2:7)\n    at top (${folder}/half\0.ts:2:7)`;
    expect(await framesOf(error)).toEqual([
      expect.objectContaining({ filename: `${folder}/half\0.ts`, function: 'top', lineno: 2, colno: 7 }),
      expect.objectContaining({ filename: file, context_line: 'throw new Error(top);' }),
    ]);
  });

  it('are there for an error of our own', async () => {
    const frames = await framesOf(new Error('Fell'));
    expect(frames.at(-1)?.context_line).toContain("new Error('Fell')");
  });

  it('are there for every error of a series, in order, once a flush is done', async () => {
    const lines = ['first', 'second', 'third'].map((word) => `throw new Error('${word}');`);
    lines.forEach((line, index) => {
      const file = join(folder, `series-${index}.ts`);
      writeFileSync(file, `${line}\n`);
      const error = new Error('Fell');
      error.stack = `Error: Fell\n    at climb (${file}:1:7)`;
      Sentry.captureException(error);
    });
    expect(await Sentry.flush(2000)).toBe(true);
    expect(sent.map(({ exception }) => exception?.values[0].stacktrace?.frames[0].context_line)).toEqual(lines);
  });
});

describe('readOnlyCode', () => {
  type ReadEvent = { event_id: string; exception?: { values: [] } };
  type Read = { event: ReadEvent; finish: () => void; fail: (error: Error) => void };

  /** The integration with a read that ends when the test says so. */
  function integration() {
    const started: Read[] = [];
    const { processEvent } = readOnlyCode({
      name: 'ContextLines',
      processEvent: (event: ReadEvent) =>
        new Promise<ReadEvent>((resolve, reject) => {
          started.push({ event, finish: () => resolve(event), fail: reject });
        }),
    });
    return { started, processEvent };
  }

  const failed = (id: string): ReadEvent => ({ event_id: id, exception: { values: [] } });
  const startedIds = (started: Read[]) => started.map(({ event }) => event.event_id);
  /** Long enough for every step that waits on nothing but promises. */
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads for one event at a time, in the order they came', async () => {
    const { started, processEvent } = integration();
    const events = ['a', 'b', 'c'].map(failed);
    const processed = events.map((event) => processEvent(event));
    for (const [index, event] of events.entries()) {
      await nextTurn();
      expect(started.map((read) => read.event)).toEqual(events.slice(0, index + 1));
      started[index].finish();
      expect(await processed[index]).toBe(event);
    }
    // And again once nothing waits.
    void processEvent(failed('d'));
    await nextTurn();
    expect(started).toHaveLength(4);
  });

  it('takes an event that comes in while the turn passes on behind the ones that wait', async () => {
    const { started, processEvent } = integration();
    void processEvent(failed('a'));
    void processEvent(failed('b'));
    await nextTurn();
    started[0].finish();
    // One at every step of the way.
    for (const id of ['c', 'd', 'e', 'f', 'g', 'h']) {
      void processEvent(failed(id));
      await Promise.resolve();
    }
    await nextTurn();
    expect(startedIds(started)).toEqual(['a', 'b']);
    started[1].finish();
    await nextTurn();
    expect(startedIds(started)).toEqual(['a', 'b', 'c']);
  });

  it('lets an event go without its lines after the longest wait, and still reads for one at a time', async () => {
    const { started, processEvent } = integration();
    const [first, second] = [failed('a'), failed('b')];
    const processed = Promise.all([processEvent(first), processEvent(second)]);
    await vi.advanceTimersByTimeAsync(999);
    const third = failed('c');
    const processedThird = processEvent(third);
    await vi.advanceTimersByTimeAsync(1);
    expect(await processed).toEqual([first, second]);
    // The one with the turn has had its longest wait, so the next one goes straight on.
    const fourth = failed('d');
    expect(await processEvent(fourth)).toBe(fourth);
    expect(startedIds(started)).toEqual(['a']);

    started[0].finish();
    await nextTurn();
    expect(startedIds(started)).toEqual(['a', 'c']);
    started[1].finish();
    expect(await processedThird).toBe(third);
    void processEvent(failed('e'));
    await nextTurn();
    expect(startedIds(started)).toEqual(['a', 'c', 'e']);
  });

  it('leaves nothing behind once every event is done', async () => {
    const { started, processEvent } = integration();
    const processed = Promise.all([processEvent(failed('a')), processEvent(failed('b'))]);
    await nextTurn();
    started[0].finish();
    await nextTurn();
    started[1].finish();
    await processed;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets an event go without its lines when a read fails, and goes on', async () => {
    const { started, processEvent } = integration();
    const first = processEvent(failed('a'));
    const second = processEvent(failed('b'));
    await nextTurn();
    started[0].fail(new Error('No such file'));
    expect(await first).toEqual(failed('a'));
    await nextTurn();
    started[1].finish();
    expect(await second).toEqual(failed('b'));
  });

  it('lets an event go without its lines when a read throws at once, and goes on', async () => {
    const { processEvent } = readOnlyCode({
      name: 'ContextLines',
      processEvent: (event: ReadEvent): Promise<ReadEvent> => {
        if (event.event_id === 'a') {
          throw new Error('No such file');
        }
        return Promise.resolve(event);
      },
    });
    const events = [failed('a'), failed('b')];
    expect(await Promise.all(events.map((event) => processEvent(event)))).toEqual(events);
  });

  it('hands on the hint and the client, which says how many lines there are', async () => {
    const processEvent = vi.fn((event: ReadEvent, _hint: object, _client: object) => Promise.resolve(event));
    const [hint, client] = [{ event_id: 'a' }, { name: 'client' }];
    await readOnlyCode({ name: 'ContextLines', processEvent }).processEvent(failed('a'), hint, client);
    expect(processEvent).toHaveBeenCalledOnce();
    expect(processEvent.mock.calls[0].slice(1)).toEqual([hint, client]);
  });

  it('does not hold up an event without an exception', async () => {
    const { started, processEvent } = integration();
    void processEvent(failed('a'));
    const transaction: ReadEvent = { event_id: 'b' };
    expect(await processEvent(transaction)).toBe(transaction);
    expect(started).toHaveLength(1);
  });

  it('passes by nothing the SDK would change', async () => {
    const contextLines = Sentry.contextLinesIntegration();
    const transaction = { type: 'transaction', event_id: 'b' } as const;
    expect(await contextLines.processEvent?.(transaction, {}, Sentry.getClient()!)).toBe(transaction);
    expect(transaction).toEqual({ type: 'transaction', event_id: 'b' });
  });
});
