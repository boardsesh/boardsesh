/**
 * Sentry's stack parser gets only the lines it can read a frame from (#9156). The
 * frames are what issues group on, so for every stack V8 prints they have to be
 * exactly the ones the SDK's own parser finds in the whole text.
 */
import vm from 'node:vm';
import * as Sentry from '@sentry/node';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vite-plus/test';
import { boundedStackParser } from '@boardsesh/db/client/stack-lines';

const parseWhole = Sentry.defaultStackParser;
const parseBounded = boundedStackParser(parseWhole);

async function failure(attempt: () => unknown): Promise<Error> {
  try {
    await attempt();
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected a failure');
}

async function climb(moves: number): Promise<never> {
  await Promise.resolve();
  if (moves > 0) {
    return await climb(moves - 1);
  }
  throw new Error('Fell at the top');
}

class Wall {
  static reset(): never {
    throw new Error('static');
  }
  get angle(): number {
    throw new TypeError('getter');
  }
  ['at the top'](): never {
    throw new Error('a name with the mark in it');
  }
}

const failures: Array<[string, () => unknown]> = [
  ['a long async stack', () => climb(12)],
  ['Promise.all', () => Promise.all([Promise.resolve(), climb(2)])],
  ['a static method', () => Wall.reset()],
  ['a getter', () => new Wall().angle],
  ['a computed name', () => new Wall()['at the top']()],
  ['a native callback', () => [1].map(() => Wall.reset())],
  ['a native error', () => JSON.parse('{"at x (/a:1:1)": ')],
  ['code in a vm, under a path with spaces', () => vm.runInNewContext('throw new Error("vm")', {}, '/a (b)/at c.js')],
  ['an eval in an eval', () => vm.runInThisContext(`eval('eval("throw new Error(1)")')`)],
  [
    'SQL and values over many lines',
    () => {
      const query = 'select created_at desc,\n  updated_at asc\n-----\nfrom ticks where a = $1';
      throw new DrizzleQueryError(query, ['meet at noon\n    at climb (/a:1:1)\nError: at x'], new Error('at x'));
    },
  ],
  [
    'a GraphQL error',
    () => {
      throw new GraphQLError('Could not save', { originalError: new Error('Nobody\nat home') });
    },
  ],
];

describe('the stack parser Sentry gets', () => {
  it.each(failures)('finds the same frames as the SDK for %s', async (_name, attempt) => {
    const { stackTraceLimit } = Error;
    // More than Sentry's own 50 needs, so its cut-off counts too.
    Error.stackTraceLimit = 200;
    const error = await failure(attempt).finally(() => (Error.stackTraceLimit = stackTraceLimit));
    const stack = error.stack ?? '';
    expect(parseWhole(stack).length).toBeGreaterThan(3);
    // Without a second argument is how the SDK asks for debug ids, with 1 for an error.
    expect(parseBounded(stack)).toEqual(parseWhole(stack));
    expect(parseBounded(stack, 1)).toEqual(parseWhole(stack, 1));
    expect(parseBounded(stack, 1, 1)).toEqual(parseWhole(stack, 1, 1));
  });

  it('finds the same frames for the spellings a test cannot make by failing', () => {
    const stack = [
      'Error: x',
      '    at new Session (/app/src/session.ts:1:2)',
      '    at Object.<anonymous> (file:///app/my%20dir/index.ts:3:4)',
      '    at Query.run [as then] (/app/node_modules/postgres/src/query.js:5:6)',
      '    at Array.map (<anonymous>)',
      '    at JSON.parse (native)',
      '    at /app/packages/web/.next/server/chunks/12.js:7:8',
      '    at eval (eval at a (eval at b (eval at c (/app/src/load.ts:9:1))), <anonymous>:1:1)',
      '    at f (data:text/javascript;base64,Zm9v:1:2)',
      '    at wasm://wasm/0053a:wasm-function[3]:0x2c',
      '    at async Promise.any (index 0)',
      `    at climb (${'/deep'.repeat(400)}/a.ts:1:2)`,
      ' at )',
      '    at ',
      '  -----',
      'Caused by: Error: y',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)\r',
    ].join('\n');
    expect(parseWhole(stack, 1)).toHaveLength(13);
    expect(parseBounded(stack, 1)).toEqual(parseWhole(stack, 1));
  });

  it('finds the frames behind any number of lines that have none', () => {
    const lines = 'at )\nError: at x\nmeet at \n'.repeat(200);
    const stack = `Error: ${lines}    at climb (/app/climb.ts:1:2)`;
    expect(parseBounded(stack, 1)).toEqual([expect.objectContaining({ function: 'climb' })]);
    expect(parseBounded(stack, 1)).toEqual(parseWhole(stack, 1));
  });

  it('stops at 50 frames, like the SDK, however long the text is', async () => {
    const stack = `Error: x\n${'    at climb (/app/climb.ts:1:2)\n'.repeat(200_000)}`;
    let given = '';
    boundedStackParser((text) => {
      given = text;
      return [];
    })(stack, 1);
    expect(given.length).toBeLessThan(5000);
    expect(parseBounded(stack, 1)).toHaveLength(50);
    expect(parseBounded(stack, 1)).toEqual(parseWhole(stack, 1));
  });

  // The SDK reads a stack before any hook, on the thread that serves requests. Its
  // own parser took up to twenty seconds for one of these.
  it.each([
    ['starts that lead nowhere', `${'at )'.repeat(100)}${' ()'.repeat(208)}`],
    ['a frame behind such starts', `${'at )'.repeat(100)}${' ()'.repeat(200)}at x`],
    ['many starts that do lead somewhere', `${'at '.repeat(100)}${' (data:'.repeat(103)}`],
    ['one start and a wide gap', `at x${' '.repeat(1000)}x`],
  ])('takes little time for a value with %s', (_name, line) => {
    const { stack = '' } = new DrizzleQueryError('insert into comments values ($1)', [`${line}\n`.repeat(200)]);
    const start = performance.now();
    for (let errors = 0; errors < 20; errors++) {
      parseBounded(stack, 1);
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});
