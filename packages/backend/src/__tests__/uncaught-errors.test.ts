/**
 * What a process prints when it ends on a failed query that nobody caught (#9165),
 * and the code it ends with. In a process of its own, because Node does the printing.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';

const backendRoot = fileURLToPath(new URL('../..', import.meta.url));
const email = 'climber@example.com';

/** Both ways to end on it. */
const failures = {
  'an uncaught error': 'setImmediate(() => { throw failure; });',
  'an unhandled rejection': 'void Promise.reject(failure);',
};

type Ending = { code: number | string | null; signal: string | null; printed: string };

/** Runs `setup` in a new process, as an entry file would, and then `fail`. One that goes on ends with 42. */
function endingOf(setup: string, fail: string, environment: Record<string, string> = {}): Promise<Ending> {
  const script = `${setup}
const { DrizzleQueryError } = await import('drizzle-orm/errors');
// Put together here: Node and Sentry show the source line of a frame.
const email = ['climber', 'example.com'].join('@');
const failure = new DrizzleQueryError('insert into "users" ("email") values ($1)', [email]);
setTimeout(() => process.exit(42), 4000);
${fail}`;
  const { VITEST: _vitest, CI: _ci, GITHUB_ACTIONS: _actions, ...inherited } = process.env;
  const env = { ...inherited, NODE_ENV: 'production' as const, DOTENV_CONFIG_PATH: '/dev/null', ...environment };
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { cwd: backendRoot, env, timeout: 60_000 },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (error.code ?? null) : 0,
          signal: error?.signal ?? null,
          printed: `${stdout}${stderr}`,
        }),
    );
  });
}

const withoutSentry = `const { keepQueryValuesOffConsole } = await import('./src/lib/redact-console.ts');
const { printUncaughtErrors } = await import('./src/lib/uncaught-errors.ts');
keepQueryValuesOffConsole();
printUncaughtErrors();`;

const backend = `await import('./src/instrument.ts');
const { printUncaughtErrors } = await import('./src/lib/uncaught-errors.ts');
printUncaughtErrors();`;

describe.each(Object.entries(failures))('a process that ends on %s', (_name, fail) => {
  it('prints the query and the frames, not the values, and ends with the code Node gives', async () => {
    const [alone, guarded] = await Promise.all([endingOf('', fail), endingOf(withoutSentry, fail)]);
    // The premise: Node prints it by itself, with the values.
    expect(alone.printed).toContain(email);
    expect(alone.code).toBe(1);

    expect(guarded.code).toBe(alone.code);
    expect(guarded.printed).not.toContain(email);
    expect(guarded.printed).toContain('values ($1)');
    expect(guarded.printed).toContain('params: [redacted]');
    expect(guarded.printed).toMatch(/\n +at /);
  }, 70_000);

  it('does so in the backend where Sentry is off', async () => {
    const { code, printed } = await endingOf(backend, fail, { SENTRY_ENVIRONMENT: 'preview' });
    expect(code).toBe(1);
    expect(printed).not.toContain(email);
    expect(printed).toContain('params: [redacted]');
  }, 70_000);
});

describe('an uncaught error that is hard to print', () => {
  it('has what it says when its copy cannot print itself', async () => {
    const { code, printed } = await endingOf(
      withoutSentry,
      `class StepFailure extends Error {
  #step = 'import';
  [Symbol.for('nodejs.util.inspect.custom')]() { return this.#step + this.message; }
}
setImmediate(() => { throw new StepFailure(failure.message); });`,
    );
    expect(code).toBe(1);
    expect(printed).not.toContain(email);
    expect(printed).toContain('This log line could not be printed safely');
    expect(printed).toContain('params: [redacted]');
  }, 70_000);

  it('ends the process with the same code when nothing can be printed', async () => {
    const closed = `${withoutSentry}\nconsole.error = () => { throw new Error('closed'); };`;
    const { code, printed } = await endingOf(closed, failures['an uncaught error']);
    expect(code).toBe(1);
    expect(printed).toBe('');
  }, 70_000);
});

describe('a graceful shutdown', () => {
  const drain =
    'process.once("SIGTERM", () => { setTimeout(() => { console.log("drained"); process.exit(0); }, 50); });';
  const stop = 'process.kill(process.pid, "SIGTERM");';

  it('is as it was', async () => {
    const [drained, killed] = await Promise.all([
      endingOf(`${withoutSentry}\n${drain}`, stop),
      endingOf(withoutSentry, stop),
    ]);
    expect(drained).toEqual({ code: 0, signal: null, printed: 'drained\n' });
    expect(killed).toEqual({ code: null, signal: 'SIGTERM', printed: '' });
  }, 70_000);
});

describe('the backend where Sentry is on', () => {
  const received: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      received.push((request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString());
      response.end('{}');
    });
  });
  let environment: Record<string, string>;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    environment = {
      // Not a private host, so Sentry is on. Nothing connects to it.
      DATABASE_URL: 'postgres://user@db.example.test/none',
      SENTRY_DSN: `http://public@127.0.0.1:${port}/1`,
      SENTRY_ENVIRONMENT: 'production',
    };
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it.each([
    ['ends on an uncaught error', failures['an uncaught error'], 1, 'onuncaughtexception'],
    ['goes on after an unhandled rejection', failures['an unhandled rejection'], 42, 'onunhandledrejection'],
  ])(
    '%s, as Sentry has it, and reports it',
    async (_name, fail, expectedCode, mechanism) => {
      received.length = 0;
      const { code, printed } = await endingOf(backend, fail, environment);
      expect(code).toBe(expectedCode);
      expect(printed).not.toContain(email);
      expect(printed).toContain('params: [redacted]');

      const events = received.filter((envelope) => envelope.includes('"exception"'));
      expect(events).toHaveLength(1);
      expect(events[0]).toContain(mechanism);
      expect(events[0]).not.toContain(email);
    },
    70_000,
  );

  it('is asked first: the server entry looks for its handlers after they are there', () => {
    const entry = readFileSync(`${backendRoot}src/index.ts`, 'utf8');
    expect(entry.indexOf("import './instrument';")).toBeGreaterThan(-1);
    expect(entry.indexOf('\nprintUncaughtErrors();\n')).toBeGreaterThan(entry.lastIndexOf('\nimport '));
    expect(entry.indexOf('\nprintUncaughtErrors();\n')).toBeLessThan(entry.indexOf('\nmain()'));
  });
});
