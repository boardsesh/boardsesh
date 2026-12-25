import { describe, expect, it, vi } from 'vite-plus/test';
import { buildSchema, getIntrospectionQuery, parse, type GraphQLObjectType } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';
import { validateOperation } from '../graphql/query-validation';

const schema = buildSchema(typeDefs.join('\n\n'));
const errorsOf = (source: string, ofSchema = schema) => validateOperation(ofSchema, parse(source));
const messagesOf = (source: string, ofSchema = schema) => errorsOf(source, ofSchema).map(({ message }) => message);
const COST_MESSAGE = expect.stringMatching(/^Introspection cost limit of \d+ exceeded$/);

/** What tools send to read a schema, with every option. */
const FULL_INTROSPECTION = getIntrospectionQuery({
  descriptions: true,
  specifiedByUrl: true,
  directiveIsRepeatable: true,
  schemaDescription: true,
  inputValueDeprecation: true,
  experimentalDirectiveDeprecation: true,
  oneOf: true,
});
const EVERY_TYPE = '__schema { types { ...FullType } }';
/** `FullType`, which asks for everything about a type, and the two fragments it needs. */
const FRAGMENTS = FULL_INTROSPECTION.slice(FULL_INTROSPECTION.indexOf('fragment '));
const oneType = (name: string) => `__type(name: ${name}) {
  kind name description possibleTypes { name } enumValues { name description } inputFields { name type { name } }
  fields(includeDeprecated: true) {
    name description isDeprecated args { name description type { name kind ofType { name kind } } }
    type { name kind ofType { name kind ofType { name kind ofType { name kind } } } }
  }
}`;

/** The field under this many names. */
const aliases = (count: number, field: string, name = 'name') =>
  Array.from({ length: count }, (_, index) => `${name}${index}: ${field}`).join(' ');

const TWO_INTROSPECTIONS = aliases(2, EVERY_TYPE);

describe('the cost of an introspection', () => {
  it.each([
    ['the whole schema', FULL_INTROSPECTION],
    ['the whole schema with __typename everywhere', FULL_INTROSPECTION.replaceAll('{', '{ __typename')],
    ['the whole schema and one type', `{ ${EVERY_TYPE} ${oneType('"Climb"')} } ${FRAGMENTS}`],
    ['a fragment that stands there twice', `{ __schema { types { ...FullType ...FullType } } } ${FRAGMENTS}`],
    [
      'a fragment that stands in an inline fragment too',
      `{ __schema { types { ...FullType ... { ...FullType } } } } ${FRAGMENTS}`,
    ],
    ['one type', `{ ${oneType('"Mutation"')} }`],
    ['ten types', `{ ${aliases(10, oneType('"Climb"'))} }`],
    ['a type that is not there', '{ __type(name: "Missing") { name fields { name } } }'],
    ['a type that a variable names', `query ($type: String!) { ${oneType('$type')} }`],
    [
      'the types an operation starts from',
      `{ __schema { queryType { ...FullType } mutationType { ...FullType } } } ${FRAGMENTS}`,
    ],
    [
      'the inputs of all mutations',
      '{ __type(name: "Mutation") { fields { name args { name type { ofType { name inputFields { name } } } } } } }',
    ],
    ['the types of all fields', '{ __schema { types { fields { type { fields { name type { name } } } } } } }'],
  ])('is within the limit for %s', (_what, source) => {
    expect(errorsOf(source)).toEqual([]);
  });

  it.each([
    ['two introspections', `{ ${TWO_INTROSPECTIONS} } ${FRAGMENTS}`],
    ['two lists of types in one', `{ __schema { ${aliases(2, 'types { ...FullType }')} } } ${FRAGMENTS}`],
    [
      'two fragments with one each',
      `{ ...One ...Two } fragment One on Query { one: ${EVERY_TYPE} }
      fragment Two on Query { ... { two: ${EVERY_TYPE} } } ${FRAGMENTS}`,
    ],
    ['two operations with one each', `query One { ${EVERY_TYPE} } query Two { ${EVERY_TYPE} } ${FRAGMENTS}`],
    ['types that a variable names', `query ($type: String!) { ${aliases(3, oneType('$type'))} }`],
    [
      'fragments inside each other',
      `{ __schema { queryType { fields { type { ...Outer } } } } }
      fragment Outer on __Type { ${aliases(20, 'ofType { ...Inner }')} }
      fragment Inner on __Type { ${aliases(20, 'ofType { name }')} }`,
    ],
    ['a field under many names', `{ __schema { types { ${aliases(210, 'kind')} } } }`],
    ['a list under many names', `{ __schema { ${aliases(110, 'types { kind }')} } }`],
    ['a list that is mostly empty', `{ __schema { types { ${aliases(110, 'interfaces { kind }')} } } }`],
    ['a text under many names', `{ __schema { types { fields { ${aliases(30, 'description')} } } } }`],
    [
      'long names',
      `{ __schema { types { fields { ${aliases(40, 'name', 'theNameOfOneFieldOfOneOfTheTypesInThisSchema')} } } } }`,
    ],
  ])('is over the limit for %s', (_what, source) => {
    expect(errorsOf(source).map((error) => error.toJSON())).toEqual([
      { message: COST_MESSAGE, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
    ]);
  });

  it('has a limit that grows with the schema', () => {
    const limitOf = (typeDefinitions: string) => {
      const [message] = messagesOf(`{ ${TWO_INTROSPECTIONS} } ${FRAGMENTS}`, buildSchema(typeDefinitions));
      return Number(/\d+/.exec(message)?.[0]);
    };
    const small = 'type Query { node: Node } type Node { name: String }';
    expect(limitOf(`${small} type Other { name: String, node: Node }`)).toBeGreaterThan(limitOf(small));
  });

  it('counts deprecated fields too', () => {
    const fields = (directive: string) => aliases(20, `Int ${directive}`, 'field');
    const source = `{ __type(name: "Query") { ${aliases(150, 'fields(includeDeprecated: true) { name }')} } }`;
    expect(messagesOf(source, buildSchema(`type Query { ${fields('')} }`))).toEqual([COST_MESSAGE]);
    expect(messagesOf(source, buildSchema(`type Query { ${fields('@deprecated')} }`))).toEqual([COST_MESSAGE]);
  });

  it('counts an introspection below a field of our own', () => {
    const ownSchema = buildSchema('type Query { node: Query, name: String }');
    expect(errorsOf(`{ node { ${aliases(200, 'name')} ${EVERY_TYPE} } } ${FRAGMENTS}`, ownSchema)).toEqual([]);
    expect(messagesOf(`{ node { ${TWO_INTROSPECTIONS} } } ${FRAGMENTS}`, ownSchema)).toEqual([COST_MESSAGE]);
  });

  it('is counted until it is over the limit', () => {
    const ownSchema = buildSchema('type Query { name: String }');
    const readFields = vi.spyOn(ownSchema.getType('Query') as GraphQLObjectType, 'getFields');
    const callsFor = (count: number) => {
      readFields.mockClear();
      const source = `{ __schema { ${aliases(count, `queryType { ${aliases(10, 'fields { name }')} }`)} } }`;
      expect(messagesOf(source, ownSchema)).toEqual([COST_MESSAGE]);
      return readFields.mock.calls.length;
    };
    callsFor(100);
    expect(callsFor(110)).toBe(callsFor(100));
  });

  it('goes through the types no further once it is over the limit', () => {
    const ownSchema = buildSchema('type Query { name: String }');
    const queryType = ownSchema.getType('Query') as GraphQLObjectType;
    const readType = vi.spyOn(ownSchema.getTypeMap(), 'Query', 'get').mockReturnValue(queryType);
    const callsFor = (count: number) => {
      readType.mockClear();
      const source = `query ($type: String!) { ${aliases(count, oneType('$type'))} }`;
      expect(messagesOf(source, ownSchema)).toEqual([COST_MESSAGE]);
      return readType.mock.calls.length;
    };
    callsFor(5);
    expect(callsFor(10)).toBe(callsFor(5));
  });

  it('has one limit for all operations on a schema', () => {
    const ownSchema = buildSchema('type Query { name: String, node: Node } type Node { name: String }');
    const readFields = vi.spyOn(ownSchema.getType('Node') as GraphQLObjectType, 'getFields');
    expect(errorsOf('{ name }', ownSchema)).toEqual([]);
    expect(readFields).toHaveBeenCalled();
    readFields.mockClear();
    expect(errorsOf('{ name __typename }', ownSchema)).toEqual([]);
    expect(readFields).not.toHaveBeenCalled();
  });

  it('takes a schema with a default value that graphql-js cannot print', () => {
    const ownSchema = buildSchema('scalar JSON type Query { field(argument: JSON = { key: 1 }): Int }');
    expect(errorsOf('{ field }', ownSchema)).toEqual([]);
    expect(errorsOf(FULL_INTROSPECTION, ownSchema)).toEqual([]);
  });

  it('counts fragments that use each other', () => {
    const levels = Array.from(
      { length: 10 },
      (_, level) => `fragment Level${level} on __Type { ${aliases(2, `ofType { ...Level${level + 1} }`)} }`,
    );
    const source = `{ __schema { types { ...Level0 } } } ${levels.join(' ')} fragment Level10 on __Type { name }`;
    const typeOfTypes = schema.getType('__Type') as GraphQLObjectType;
    const readFields = vi.spyOn(typeOfTypes, 'getFields');
    expect(errorsOf(source)).toEqual([]);
    expect(readFields.mock.calls.length).toBeLessThan(200);
    readFields.mockRestore();
  });

  it('is checked once everything else is right', () => {
    const conflict = 'same: __typename same: __schema { description }';
    expect(messagesOf(`{ ${TWO_INTROSPECTIONS} ${conflict} missing } ${FRAGMENTS}`)).toEqual([
      'Cannot query field "missing" on type "Query".',
    ]);
    expect(messagesOf(`{ ${TWO_INTROSPECTIONS} ${conflict} } ${FRAGMENTS}`)).toEqual([COST_MESSAGE]);
  });

  it('leaves a fragment cycle to the rule about those', () => {
    const source = '{ __schema { types { ...Cycle } } } fragment Cycle on __Type { name ofType { ...Cycle } }';
    expect(messagesOf(source)).toEqual(['Cannot spread fragment "Cycle" within itself.']);
  });
});
