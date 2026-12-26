import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildSchema,
  GraphQLError,
  MaxIntrospectionDepthRule,
  parse,
  print,
  validate,
  ValidationContext,
  type DocumentNode,
} from 'graphql';
import { createYoga, envelop, useSchema, type Plugin } from 'graphql-yoga';
import { documentForMergeRule } from '../graphql/merge-rule-document';
import {
  operationLimitsPlugin,
  OperationTooLongError,
  parseOperation,
  validateOperation,
} from '../graphql/query-validation';
import { MAX_OPERATION_CHARACTERS, MAX_OPERATION_LINES, MAX_OPERATION_TOKENS } from '../graphql/request-limits';

const schema = buildSchema(`
  type Query { node: Node, side: Side, scalar: Int }
  type Mutation { node: Node }
  type Subscription { node: Node }
  type Node { child: Node, scalar: Int, named(name: String, limit: Int, scope: Scope): Node, isNamed(name: ID): Boolean }
  input Scope { name: String, limit: Int }
  union Side = Left | Right
  type Left { width(name: String): Int, node: Node }
  type Right { width(name: String): Int, node: Node }
`);

afterEach(() => {
  vi.restoreAllMocks();
});

function nestedFields(depth: number): string {
  return `${'child { '.repeat(depth)}scalar${' }'.repeat(depth)}`;
}

function errors(source: string): string[] {
  return validateOperation(schema, parse(source)).map((error) => error.message);
}

describe('shared HTTP and WebSocket operation limits', () => {
  it.each(['query', 'mutation', 'subscription'])('allows a depth-ten %s and rejects depth eleven', (operation) => {
    expect(errors(`${operation} { node { ${nestedFields(8)} } }`)).toEqual([]);
    expect(errors(`${operation} { node { ${nestedFields(9)} } }`)).toContain(
      'Syntax Error: Query depth limit of 10 exceeded, found 11.',
    );
  });

  it('follows named fragments and nested inline fragments', () => {
    expect(errors(`{ node { ...Deep } } fragment Deep on Node { ${nestedFields(9)} }`)).toEqual(
      expect.arrayContaining([expect.stringContaining('Query depth limit of 10 exceeded')]),
    );
    expect(errors(`{ node { ... on Node { ${nestedFields(9)} } } }`)).toEqual(
      expect.arrayContaining([expect.stringContaining('Query depth limit of 10 exceeded')]),
    );
  });

  it('charges aliases separately at the cost boundary', () => {
    const fields = Array.from({ length: 5000 }, (_, index) => `field${index}: scalar`).join(' ');
    expect(errors(`{ ${fields} }`)).toEqual([]);
    expect(errors(`{ ${fields} extra: scalar }`)).toEqual([
      'Syntax Error: Query Cost limit of 5000 exceeded, found 5001.',
    ]);
  });

  it('charges repeated fragment spreads beneath separate aliases', () => {
    const fields = Array.from({ length: 1000 }, (_, index) => `field${index}: node { ...Fields }`).join(' ');
    expect(errors(`{ ${fields} } fragment Fields on Node { scalar }`)).toEqual(
      expect.arrayContaining([expect.stringContaining('Query Cost limit of 5000 exceeded')]),
    );
  });

  it('validates every operation in a document', () => {
    const source = `query Safe { scalar } query Deep { node { ...Fields } }
      fragment Fields on Node { ${nestedFields(9)} }`;
    expect(errors(source)).toEqual(expect.arrayContaining([expect.stringContaining('Query depth limit')]));
  });

  it('rejects fragment cycles using normal validation without recursion failure', () => {
    expect(errors('{ node { ...Cycle } } fragment Cycle on Node { child { ...Cycle } }')).toEqual(
      expect.arrayContaining([expect.stringContaining('Cannot spread fragment "Cycle" within itself')]),
    );
  });

  it('keeps ordinary schema validation', () => {
    expect(errors('{ missing }')).toEqual(['Cannot query field "missing" on type "Query".']);
  });
});

describe('fields that have to merge', () => {
  const operationWith = (fields: string) =>
    fields.includes('...Named') ? `{ ${fields} } fragment Named on Node { isNamed(name: "a") }` : `{ ${fields} }`;
  /** What graphql-js says itself. */
  const conflicts = (source: string) => validate(schema, parse(source)).map(({ message }) => message);

  it.each([
    'node { named(name: "a") { scalar } named(name: "a") { child { scalar } } }',
    'node { isNamed(name: "a") isNamed(name: "a") }',
    'node { isNamed(name: "0") } other: node { isNamed(name: "a") }',
    'node { named(name: "a", limit: 1) { scalar } named(limit: 1, name: "a") { scalar } }',
    'node { named(scope: { name: "a", limit: 1 }) { scalar } named(scope: { limit: 1, name: "a" }) { scalar } }',
    'node { ...Named ... { isNamed(name: "a") } }',
    'node { scalar scalar child { scalar } child { scalar isNamed } child { scalar } }',
    'node { ... { isNamed(name: "a") ... on Node { ... on Node { isNamed(name: "a") } } } }',
    'side { ... on Left { width(name: "a") } ... on Right { width(name: "b") } }',
  ])('takes { %s }', (fields) => {
    const source = operationWith(fields);
    expect(conflicts(source)).toEqual([]);
    expect(errors(source)).toEqual([]);
  });

  it.each([
    'node { isNamed(name: "a") isNamed(name: "b") }',
    'node { isNamed(name: "a") isNamed(name: "a") isNamed(name: "b") }',
    'node { isNamed(name: "0") isNamed(name: 0) }',
    'node { isNamed(name: "a") isNamed }',
    'node { isNamed(name: "a") isNamed: scalar }',
    'node { named(name: "a") { scalar } named(name: "b") { scalar } }',
    'node { named(name: "a") { scalar } named(name: "a") { scalar: isNamed } }',
    'node { named(name: "a", limit: 1) { scalar } named(name: "a", limit: 2) { scalar } }',
    'node { named(scope: { name: "a" }) { scalar } named(scope: { name: "b" }) { scalar } }',
    'node { ...Named ... { isNamed(name: "b") } }',
    'node { child { scalar } child { scalar } child { scalar: isNamed } }',
    'node { ... { isNamed(name: "a") } ... { isNamed(name: "b") } }',
    'node { ... on Node { ... on Node { isNamed(name: "a") } ... { isNamed(name: "b") } } }',
    'side { ... on Left { width(name: "a") ... { width(name: "b") } } ... on Right { width(name: "b") } }',
  ])('refuses { %s } as graphql-js does', (fields) => {
    const source = operationWith(fields);
    // It can say the same of a set of fields and of the one around it.
    const messages = new Set(conflicts(source));
    expect(messages.size).toBe(1);
    expect(new Set(errors(source))).toEqual(messages);
  });

  it('points at the fields in the text that was sent', () => {
    const document = parse('{ node { isNamed(name: "a") isNamed(name: "b") } }');
    expect(validateOperation(schema, document).map((error) => error.toJSON())).toEqual(
      validate(schema, document).map((error) => error.toJSON()),
    );
  });

  it('are the same in the shorter document', () => {
    const fields = 'scalar ... { scalar ... on Node { child { scalar } ... { child { scalar scalar } } } }';
    const document = documentForMergeRule(parse(`{ node { ${fields} ... on Node { ... on Node { ${fields} } } } }`));
    expect(print(document)).toBe(
      print(parse('{ node { scalar ... on Node { child { scalar } } ... on Node { scalar child { scalar } } } }')),
    );
  });

  it('give one error for fields that stand there twice', () => {
    const source = '{ node { isNamed(name: "a") isNamed(name: "a") isNamed(name: "b") } }';
    expect(errors(source)).toEqual([...new Set(conflicts(source))]);
  });

  it('are checked once everything else is right', () => {
    const conflict = 'node { isNamed(name: "a") isNamed(name: "b") }';
    expect(errors(`{ ${conflict} missing }`)).toEqual(['Cannot query field "missing" on type "Query".']);
    expect(errors(`{ ${conflict} other: node { ${nestedFields(9)} } }`)).toEqual([
      'Syntax Error: Query depth limit of 10 exceeded, found 11.',
    ]);
  });
});

describe('the depth of an introspection', () => {
  const lists = (depth: number) => `${'fields { type { '.repeat(depth)}name${' } }'.repeat(depth)}`;

  it.each([
    [`{ __schema { types { ${lists(2)} } } }`, 0],
    [`{ __schema { types { ${lists(3)} } } }`, 1],
    [
      `{ __type(name: "Node") { ...Outer } } fragment Outer on __Type { ${lists(1)} ...Inner }
      fragment Inner on __Type { ${lists(2)} }`,
      0,
    ],
    [
      `{ __schema { types { ...Outer } } } fragment Outer on __Type { interfaces { ...Inner } }
      fragment Inner on __Type { ${lists(2)} }`,
      1,
    ],
    [
      `{ first: __schema { types { ...Lists } } second: __schema { types { possibleTypes { ...Lists } } } }
      fragment Lists on __Type { ${lists(2)} }`,
      1,
    ],
  ])('gives %s as many errors as graphql-js does: %i', (source, count) => {
    const document = parse(source);
    const expected = validate(schema, document, [MaxIntrospectionDepthRule]);
    expect(expected).toHaveLength(count);
    expect(validateOperation(schema, document, [MaxIntrospectionDepthRule])).toEqual(expected);
  });

  it('counts the lists of a fragment', () => {
    const document = parse(`{ __schema { types { ...Named ofType { ...Named } } } }
      fragment Named on __Type { name }`);
    const getFragment = vi.spyOn(ValidationContext.prototype, 'getFragment');
    expect(validateOperation(schema, document, [MaxIntrospectionDepthRule])).toEqual([]);
    expect(getFragment).toHaveBeenCalledTimes(1);
  });
});

describe("limits on an operation's text", () => {
  /** An operation of exactly this many tokens: two braces and one field each. */
  const operationOfTokens = (tokens: number) => `{ ${'scalar '.repeat(tokens - 2)}}`;

  it('takes an operation at the token limit and refuses the next token', () => {
    expect(parseOperation(operationOfTokens(MAX_OPERATION_TOKENS)).definitions).toHaveLength(1);
    expect(() => parseOperation(operationOfTokens(MAX_OPERATION_TOKENS + 1))).toThrow(
      new OperationTooLongError({ unit: 'tokens', limit: MAX_OPERATION_TOKENS }),
    );
  });

  it('takes text at the character limit and refuses the next character', () => {
    const operation = '{ scalar }'.padEnd(MAX_OPERATION_CHARACTERS);
    expect(parseOperation(operation).definitions).toHaveLength(1);
    expect(() => parseOperation(`${operation} `)).toThrow(
      new OperationTooLongError({
        unit: 'characters',
        size: MAX_OPERATION_CHARACTERS + 1,
        limit: MAX_OPERATION_CHARACTERS,
      }),
    );
  });

  it.each(['\n', '\r\n', '\r'])('takes text at the line limit and refuses the next line (%j)', (lineEnd) => {
    const operation = `{ scalar }${lineEnd.repeat(MAX_OPERATION_LINES - 1)}`;
    expect(parseOperation(operation).definitions).toHaveLength(1);
    expect(() => parseOperation(operation + lineEnd)).toThrow(
      new OperationTooLongError({ unit: 'lines', size: MAX_OPERATION_LINES + 1, limit: MAX_OPERATION_LINES }),
    );
  });

  it('is checked before Yoga remembers the text', async () => {
    const documentCache = new Map<string, DocumentNode>();
    const errorCache = new Map<string, Error>();
    const yoga = createYoga({
      schema,
      plugins: [operationLimitsPlugin()],
      parserAndValidationCache: { documentCache, errorCache },
      logging: false,
    });
    const send = async (query: string) => {
      const answer = await yoga.fetch('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query }),
      });
      return (await answer.json()) as unknown;
    };

    expect(await send('{ scalar }')).toEqual({ data: { scalar: null } });
    expect(await send('{ scalar }'.padEnd(MAX_OPERATION_CHARACTERS + 1))).toMatchObject({
      errors: [{ message: 'The operation is too long: the limit is 20000 characters' }],
    });
    expect([...documentCache.keys(), ...errorCache.keys()]).toEqual(['{ scalar }']);
  });

  it('answers with a code every app knows and none of the text', () => {
    const error = new OperationTooLongError({ unit: 'tokens', limit: MAX_OPERATION_TOKENS });
    expect(error.toJSON()).toEqual({
      message: 'The operation is too long: the limit is 1000 tokens',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    });
  });

  it('leaves other syntax errors as they are', () => {
    const syntaxError = (() => {
      try {
        return parseOperation('{ scalar');
      } catch (error) {
        return error;
      }
    })();
    expect(syntaxError).toBeInstanceOf(GraphQLError);
    expect(syntaxError).not.toBeInstanceOf(OperationTooLongError);
  });
});

// The package has two builds. A process that loads both has two copies of every class in it,
// and graphql-js refuses a schema of the other copy.
describe.each<[string, () => Promise<typeof import('graphql')>]>([
  ['the CommonJS build', async () => createRequire(import.meta.url)('graphql') as typeof import('graphql')],
  ['the module build', () => import('graphql/index.mjs' as string) as Promise<typeof import('graphql')>],
])('the limits with an engine that is %s of graphql-js', (_name, load) => {
  async function errorsOf(source: string): Promise<unknown[]> {
    const graphql = await load();
    const ownFunctions: Plugin = {
      onParse: ({ setParseFn }) => setParseFn(graphql.parse),
      onValidate({ setValidationFn, addValidationRule }) {
        setValidationFn(graphql.validate);
        graphql.specifiedRules.forEach(addValidationRule);
      },
    };
    const engine = envelop({
      plugins: [
        ownFunctions,
        useSchema(graphql.buildSchema(print(parse('type Query { scalar: Int, node: Query }')))),
        operationLimitsPlugin(),
      ],
    })();
    try {
      return [...engine.validate(engine.schema, engine.parse(source))];
    } catch (error) {
      return [error];
    }
  }

  it.each([
    ['takes a valid operation', '{ scalar node { scalar } }', []],
    ['checks the fields that have to merge', '{ same: scalar same: __typename }', ['Fields "same" conflict because']],
    [
      'names a conflict when the rest is right',
      '{ same: scalar same: __typename missing }',
      ['Cannot query field "missing"'],
    ],
    ['checks the depth', `{ ${'node { '.repeat(11)}scalar${' }'.repeat(11)} }`, ['Syntax Error: Query depth limit']],
    [
      'checks the depth of an introspection',
      '{ __schema { types { fields { type { fields { type { fields { name } } } } } } } }',
      ['Maximum introspection depth exceeded'],
    ],
    [
      'checks the cost of an introspection',
      `{ __schema { types { ${Array.from({ length: 30 }, (_, index) => `list${index}: fields { name }`).join(' ')} } } }`,
      ['Introspection cost limit of'],
    ],
    ['checks the tokens', `{ ${'scalar '.repeat(MAX_OPERATION_TOKENS)} }`, ['The operation is too long: the limit is']],
  ])('%s', async (_what, source, expected) => {
    const errors = await errorsOf(source);
    expect(errors).toEqual(expected.map((text) => expect.objectContaining({ message: expect.stringContaining(text) })));
  });

  it.each(['{ missing }', '{ same: scalar same: __typename }'])(
    'gives the engine its own errors for %s',
    async (source) => {
      const { GraphQLError: EngineError } = await load();
      expect(await errorsOf(source)).toEqual([expect.any(EngineError)]);
    },
  );
});
