import { describe, expect, it } from 'vite-plus/test';
import { buildSchema, GraphQLError, parse, validate, type FieldNode, type ValidationRule } from 'graphql';
import { validateOperation } from '../graphql/query-validation';

const schema = buildSchema(`
  type Query { node: Node }
  type Subscription { node: Node }
  type Node { child: Node, scalar: Int, other: Int }
`);

/** The same text with each number below `count` for `#`. */
const numbered = (count: number, text: string) =>
  Array.from({ length: count }, (_, index) => text.replaceAll('#', String(index))).join(' ');
const jsonOf = (errors: readonly GraphQLError[]) => errors.map((error) => error.toJSON());

/** What graphql-js says itself, and what our validation says. */
function bothErrors(source: string) {
  const document = parse(source);
  return [validate(schema, document), validateOperation(schema, document)] as const;
}

describe('the conflicts in an answer', () => {
  it.each([9, 10])('are all there when there are %i', (count) => {
    const [expected, errors] = bothErrors(`{ node { ${numbered(count, 'a#: scalar a#: other')} } }`);
    expect(errors).toHaveLength(count);
    expect(jsonOf(errors)).toEqual(jsonOf(expected));
  });

  it('are the first ten when there are more', () => {
    const [expected, errors] = bothErrors(`{ node { ${numbered(12, 'a#: scalar a#: other')} } }`);
    expect(expected).toHaveLength(12);
    expect(jsonOf(errors)).toEqual(jsonOf(expected.slice(0, 10)));
  });

  it('are looked for until there are ten', () => {
    let found = 0;
    // Our validation knows graphql-js's rule by its name.
    const OverlappingFieldsCanBeMergedRule: ValidationRule = (context) => ({
      Field(node) {
        context.reportError(new GraphQLError('Conflict', { nodes: [node, node] }));
        found += 1;
      },
    });
    const document = parse(`{ ${numbered(12, 'node#: node')} }`);
    expect(validateOperation(schema, document, [OverlappingFieldsCanBeMergedRule])).toHaveLength(10);
    expect(found).toBe(10);
  });

  it('each name their two fields and not the fields inside', () => {
    const document = parse(`{
      node {
        child { a: scalar b: scalar }
        child { a: other b: other }
      }
    }`);
    const [expected] = validate(schema, document);
    const errors = validateOperation(schema, document);
    expect(expected.nodes).toHaveLength(6);
    expect(jsonOf(errors)).toEqual([
      {
        message: expected.message,
        locations: [
          { line: 3, column: 9 },
          { line: 4, column: 9 },
        ],
      },
    ]);
    expect(errors[0].nodes?.map((node) => (node as FieldNode).name.value)).toEqual(['child', 'child']);
  });

  it('have a message of at most 1,000 characters', () => {
    const fields = (field: string) => numbered(20, `name#: ${field}`);
    const [[expected], errors] = bothErrors(`{ node { child { ${fields('scalar')} } child { ${fields('other')} } } }`);
    expect(expected.message.length).toBeGreaterThan(1_000);
    expect(errors.map(({ message }) => message)).toEqual([`${expected.message.slice(0, 999)}…`]);
  });
});

describe('the other validation errors', () => {
  it('are the same list as from graphql-js', () => {
    const [expected, errors] = bothErrors(`{ node { ${numbered(12, 'missing#')} } }`);
    expect(errors).toHaveLength(12);
    expect(jsonOf(errors)).toEqual(jsonOf(expected));
  });

  it('name the first ten places in the document', () => {
    const [[expected], errors] = bothErrors(`subscription { ${numbered(13, 'node#: node { scalar }')} }`);
    expect(expected.locations).toHaveLength(12);
    expect(jsonOf(errors)).toEqual([{ ...expected.toJSON(), locations: expected.locations?.slice(0, 10) }]);
  });

  it('have a message of at most 1,000 characters', () => {
    const [[expected], errors] = bothErrors(`{ node { ${'missing'.repeat(150)} } }`);
    expect(errors.map(({ message }) => message)).toEqual([`${expected.message.slice(0, 999)}…`]);
  });

  it('keep a message of exactly 1,000 characters', () => {
    const message = 'm'.repeat(1_000);
    const rule: ValidationRule = (context) => ({ Field: () => context.reportError(new GraphQLError(message)) });
    expect(jsonOf(validateOperation(schema, parse('{ node }'), [rule]))).toEqual([{ message }]);
  });

  it('keep their extensions and the error they were made from', () => {
    const message = 'Refused:\n  this field';
    const originalError = new Error('original');
    const rule: ValidationRule = (context) => ({
      Field: (node) =>
        context.reportError(new GraphQLError(message, { nodes: node, extensions: { code: 'REFUSED' }, originalError })),
    });
    const [error] = validateOperation(schema, parse('{ node }'), [rule]);
    expect(error).toMatchObject({ message, extensions: { code: 'REFUSED' } });
    expect(error.originalError).toBe(originalError);
  });
});

it.each(['OwnRule', 'OverlappingFieldsCanBeMergedRule'])('gives %s a copy without locations', (name) => {
  const locations: unknown[] = [];
  const rule: ValidationRule = (context) => ({
    Field(node) {
      locations.push(node.loc);
      context.reportError(new GraphQLError('Refused', { nodes: [node, node] }));
    },
  });
  // Our validation knows graphql-js's rule by its name.
  Object.defineProperty(rule, 'name', { value: name });
  const [error] = validateOperation(schema, parse('{ node }'), [rule]);
  expect(locations).toEqual([undefined]);
  // The error points at the client's document.
  expect(error.locations).toEqual([
    { line: 1, column: 3 },
    { line: 1, column: 3 },
  ]);
});

it.each(['{ node { scalar } }', '{ node { missing } }', '{ node { a: scalar a: other } }'])(
  'leaves the document of %s as it was and points at its nodes',
  (source) => {
    const document = parse(source);
    const nodes = validateOperation(schema, document).flatMap((error) => error.nodes ?? []);
    expect(document).toEqual(parse(source));
    expect(nodes.map(({ loc }) => source.slice(loc?.start, loc?.end))).toEqual(
      validate(schema, document).flatMap((error) => error.nodes?.map(({ loc }) => source.slice(loc?.start, loc?.end))),
    );
  },
);
