// @vitest-environment node
import { createRequire } from 'node:module';
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { installErrorPrinting } from '../error-printing.server';

const PRINTER = Symbol.for('nodejs.util.inspect.custom');
const errorPrototype = Error.prototype as { [PRINTER]?: unknown };

/** The stacks Next's own printer took the frames from. */
const readStacks: string[] = [];

/** A message with a line that looks like a frame. */
const NOTE = 'first note\n    at the gym (/second:1:1)';

function failedQuery(note: string): Error {
  const error = new Error(`Failed query: select "id" from "notes" where "text" = $1\nparams: ${note}`, {
    cause: new Error(`invalid text: "${note}"`),
  });
  return Object.assign(error, { query: 'select "id" from "notes" where "text" = $1', params: [note] });
}

const samples: [name: string, error: Error][] = [
  ['a plain error', new Error('No wall here')],
  ['an error without a message', new RangeError('')],
  ['an error of ours', new (class WallError extends Error {})('No wall here')],
  ['an error with fields', Object.assign(new Error('No wall here'), { code: 'NO_WALL', detail: { wall: 1 } })],
  ['an error with a cause', new Error('Outer', { cause: new TypeError('Inner') })],
  ['several errors', new AggregateError([new Error('One'), new Error('Two')], 'Both failed')],
  ['an aborted request', AbortSignal.abort().reason as Error],
];

describe('installErrorPrinting', () => {
  let printedByNext: string[];

  beforeAll(() => {
    // What the Next server loads first. It sets the printer and the way V8 writes a stack.
    const load = createRequire(import.meta.url);
    load('next/dist/server/node-environment-baseline.js');
    load('next/dist/server/node-environment-extensions/error-inspect.js');
    printedByNext = samples.map(([, error]) => inspect(error));

    const printInNext = errorPrototype[PRINTER] as (this: Error, ...rest: unknown[]) => unknown;
    errorPrototype[PRINTER] = function (this: Error, ...rest: unknown[]) {
      readStacks.push(String(this.stack));
      return printInNext.apply(this, rest);
    };
    installErrorPrinting();
  });

  afterAll(() => {
    delete errorPrototype[PRINTER];
    delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
  });

  it.each(samples.map(([name, error], index) => [name, error, index] as const))(
    'prints %s as Next does',
    (_name, error, index) => {
      expect(inspect(error)).toBe(printedByNext[index]);
      expect(printedByNext[index]).toContain(error.message);
    },
  );

  it('lists only the real frames, and prints the message as it is', () => {
    readStacks.length = 0;
    const printed = inspect(failedQuery(NOTE));

    expect(printed).toContain(`params: ${NOTE}`);
    expect(printed).toContain('[cause]: Error: invalid text: "first note\n');
    expect(printed).toContain('failedQuery');
    // The error and its cause.
    expect(readStacks).toHaveLength(2);
    for (const stack of readStacks) {
      expect(stack).toMatch(/^\n {4}at failedQuery /);
      expect(stack).not.toContain('gym');
    }
  });

  it.each([
    ['another one', 'changed later'],
    ['another one, as long as its first line', 'third note'],
    ['the start of it', 'first'],
  ])('prints the stack as it was written when the message is now %s', (_name, message) => {
    const error = new Error(NOTE);
    // V8 writes the stack when it is first read.
    const { stack } = error;
    error.message = message;
    readStacks.length = 0;

    expect(inspect(error)).toBe(stack);
    expect(readStacks).toEqual([]);
  });

  it.each([
    ['nobody may change', Object.freeze(new Error('No wall here'))],
    ['has something else for a message', Object.assign(new Error('No wall here'), { message: /wall/ })],
  ])('prints an error that %s', (_name, error) => {
    expect(inspect(error)).toMatch(/^Error: .*wall.*\n {4}at /);
  });

  it('goes as deep as it was asked to, also when the message was changed', () => {
    const outer = Object.assign(new Error('Outer'), { wall: { board: { angle: { degrees: 40 } } } });
    void outer.stack;
    outer.message = 'changed later';
    // Inside something else, there is one level less for the error's own fields.
    expect(inspect({ outer }, { depth: 1 })).toContain('wall: [Object]');
    expect(inspect({ outer }, { depth: 5 })).toContain('degrees: 40');
  });

  it('wraps the printer once', () => {
    const wrapped = errorPrototype[PRINTER];
    installErrorPrinting();
    expect(errorPrototype[PRINTER]).toBe(wrapped);
  });
});
