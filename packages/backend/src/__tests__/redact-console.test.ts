/**
 * Code without a backend logger prints a failed query to the console: the sync
 * packages, `graphql-ws`, Sentry about a crash. Its values stay out there too (#9165).
 */
import { Console } from 'node:console';
import util from 'node:util';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { keepQueryValuesOffConsole } from '../lib/redact-console';
import { capturingStream } from './helpers/captured-log';
import { tooLarge, unreadable } from './helpers/failed-insert';

const initSentry = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initSentry,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));
// Nothing of a worker but its entry file.
const startWorker = vi.hoisted(() => vi.fn(async () => ({ stop: vi.fn() })));
vi.mock('../workers/config', () => ({ workerConfig: () => ({ role: 'provider' }), configureWorkerPools: vi.fn() }));
vi.mock('../workers/runtime', () => ({ startWorker }));

const email = 'climber@example.com';
const insertTick = 'insert into "boardsesh_ticks" ("comment") values ($1)';
const PostgresError = postgres.PostgresError as unknown as new (fields: Record<string, string>) => Error;

function failedInsert(): DrizzleQueryError {
  const message = `invalid input syntax for type uuid: "${email}"`;
  return new DrizzleQueryError(insertTick, [email], new PostgresError({ severity: 'ERROR', code: '22P02', message }));
}

/** Reads a private field, which a copy does not have, to print itself. */
class StepFailure extends Error {
  readonly #step = 'import';
  [util.inspect.custom](): string {
    return `${this.#step}: ${this.message}`;
  }
}

function capturingConsole(): { lines: string[]; target: Console } {
  const { lines, stream } = capturingStream();
  const target = new Console(stream);
  keepQueryValuesOffConsole(target);
  return { lines, target };
}

describe('keepQueryValuesOffConsole', () => {
  it.each(['error', 'warn', 'info', 'log', 'debug', 'dirxml'] as const)(
    'takes the values out of console.%s and keeps the SQL, the code and the frames',
    (method) => {
      const { lines, target } = capturingConsole();
      target[method]('[aurora-sync] batch failed for %s:', 'kilter', failedInsert());
      target[method](`[aurora-sync] batch failed: ${failedInsert().message}`, { attempts: [failedInsert()] });

      const printed = lines.join('');
      expect(printed).not.toContain(email);
      expect(printed).toContain('batch failed for kilter:');
      expect(printed).toContain('values ($1)');
      expect(printed).toContain("code: '22P02'");
      expect(printed).toContain('at failedInsert (');
    },
  );

  it('covers the methods that print through those', () => {
    const { lines, target } = capturingConsole();
    target.dir(failedInsert(), { depth: 5 });
    target.assert(false, 'not saved', failedInsert());
    target.assert(true, 'not printed');
    target.trace('[import]', failedInsert());
    target.table([{ last: failedInsert().message }]);
    target.group(String(failedInsert()));

    const printed = lines.join('');
    expect(printed).not.toContain(email);
    expect(printed).not.toContain('not printed');
    expect(printed).toContain('Assertion failed: not saved');
  });

  it('passes everything else on as it came', () => {
    const print = vi.fn();
    const target = Object.assign(Object.create(console) as Console, { info: print });
    keepQueryValuesOffConsole(target);
    const climb = { uuid: 'a', angle: 40 };
    target.info('synced', climb, undefined, 3);

    expect(print).toHaveBeenCalledExactlyOnceWith('synced', climb, undefined, 3);
    expect(print.mock.calls[0][1]).toBe(climb);
  });

  it('prints a line without text instead of throwing when an argument cannot be read', () => {
    const { lines, target } = capturingConsole();
    target.error(`failed for ${email}`, unreadable({}, 'reason'));

    expect(lines).toEqual(['This log line could not be printed safely\n']);
  });

  it('prints what an error says when not all of it is read', () => {
    const { lines, target } = capturingConsole();
    target.error(tooLarge(failedInsert()));

    const printed = lines.join('');
    expect(printed).not.toContain(email);
    expect(printed).toContain('This log line could not be printed safely');
    expect(printed).toContain('values ($1)');
    expect(printed).toContain("code: '22P02'");
    expect(printed).toContain('at failedInsert (');
  });

  it('prints what an error says when its copy cannot print itself', () => {
    const { lines, target } = capturingConsole();
    const failure = new StepFailure(failedInsert().message);
    expect(util.inspect(failure)).toContain(`params: ${email}`);
    target.error('[import] failed:', failure, 'kilter');

    const printed = lines.join('');
    expect(printed).not.toContain(email);
    expect(printed).toContain('This log line could not be printed safely');
    expect(printed).toContain('values ($1)');
    expect(printed).toContain('params: [redacted]');
    expect(printed).toMatch(/\n +.*at .*redact-console\.test\.ts/);
  });

  it('prints what two errors say that are the cause of each other', () => {
    const { lines, target } = capturingConsole();
    const failure = failedInsert();
    failure.cause = new Error('Save failed', { cause: failure });
    target.error(unreadable(failure, 'reason'));

    const printed = lines.join('');
    expect(printed).not.toContain(email);
    expect(printed).toContain('values ($1)');
    expect(printed).toContain('Save failed');
  });
});

// Both tests load an entry file, which takes a while on a busy machine.
describe('the console of a process', { timeout: 30_000 }, () => {
  const real = globalThis.console;
  let lines: string[];

  beforeEach(() => {
    const captured = capturingStream();
    lines = captured.lines;
    globalThis.console = new Console(captured.stream);
  });

  afterEach(() => {
    globalThis.console = real;
    vi.restoreAllMocks();
  });

  it('is guarded in the backend before Sentry starts, which prints a crash with what it finds then', async () => {
    let foundBySentry: Console['error'] | undefined;
    initSentry.mockImplementation(() => {
      foundBySentry = globalThis.console.error;
    });
    await import('../instrument');
    foundBySentry?.('[crash]', failedInsert());

    expect(lines.join('')).toContain('[crash]');
    expect(lines.join('')).not.toContain(email);
  });

  it('is guarded in a worker, and prints the error it ends on', async () => {
    vi.spyOn(process, 'once').mockReturnThis();
    // Vitest listens for these itself, as nobody does in a worker.
    const others = process.rawListeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    let onUncaught: ((error: Error) => void) | undefined;
    try {
      await import('../workers/index');
    } finally {
      onUncaught = process.rawListeners('uncaughtException')[0] as typeof onUncaught;
      process.removeAllListeners('uncaughtException');
      for (const other of others) {
        process.on('uncaughtException', other as NodeJS.UncaughtExceptionListener);
      }
    }
    await vi.waitFor(() => expect(startWorker).toHaveBeenCalledOnce(), { timeout: 10_000 });
    globalThis.console.error('[kilter-sync]', failedInsert());

    expect(lines.join('')).toContain('[kilter-sync]');
    expect(lines.join('')).not.toContain(email);

    lines.length = 0;
    const exit = vi.spyOn(process, 'exit').mockReturnValue(undefined as never);
    onUncaught?.(failedInsert());
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(lines.join('')).toContain('values ($1)');
    expect(lines.join('')).not.toContain(email);
  });
});
