import {
  getIntrospectionQuery,
  GraphQLError,
  Kind,
  parse,
  type DocumentNode,
  type FieldNode,
  type GraphQLFieldResolver,
  type GraphQLObjectType,
  type GraphQLOutputType,
  type GraphQLResolveInfo,
  type GraphQLSchema,
  type SelectionSetNode,
} from 'graphql';

/** The limit, in answers to the full introspection query. */
const MAX_FULL_INTROSPECTIONS = 1.5;

/** A cost is in letters of the answer. Each field and each object counts as this many at least. */
const MIN_COST = 30;

const WITH_DEPRECATED = { includeDeprecated: true };

/** A field that an introspection asks for. */
type AskedField = Readonly<{
  /** The length of its name in the answer. */
  nameLength: number;
  /** graphql-js's own. `__typename` has none. */
  resolve?: GraphQLFieldResolver<unknown, unknown>;
  /** The fields inside. */
  fields?: readonly AskedField[];
}>;

/** The object type inside of lists and non-nulls. */
function objectTypeOf(type: GraphQLOutputType): GraphQLObjectType {
  return 'ofType' in type ? objectTypeOf(type.ofType) : (type as GraphQLObjectType);
}

/**
 * What the introspections in a valid document cost. Their answer comes from the schema
 * alone, so this goes through it as graphql-js does and adds up its fields, until the
 * cost is over `maxCost`.
 */
function introspectionCost(schema: GraphQLSchema, document: DocumentNode, maxCost = Infinity): number {
  const schemaType = schema.getType('__Schema') as GraphQLObjectType;
  const typeType = schema.getType('__Type') as GraphQLObjectType;
  const info = { schema } as GraphQLResolveInfo;
  const fragments = new Map<string, SelectionSetNode>();
  const askedFields = new Map<SelectionSetNode, readonly AskedField[]>();
  let cost = 0;

  /** The fields of a selection set. Those of a fragment stand in it once. */
  function fieldNodesIn(selectionSet: SelectionSetNode, spread = new Set<string>()): FieldNode[] {
    return selectionSet.selections.flatMap((selection) => {
      if (selection.kind === Kind.FIELD) {
        return [selection];
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        return fieldNodesIn(selection.selectionSet, spread);
      }
      const { value: name } = selection.name;
      const fragment = fragments.get(name);
      if (!fragment || spread.has(name)) {
        return [];
      }
      spread.add(name);
      return fieldNodesIn(fragment, spread);
    });
  }

  function askedFieldsIn(selectionSet: SelectionSetNode, type: GraphQLObjectType): readonly AskedField[] {
    const known = askedFields.get(selectionSet);
    if (known) {
      return known;
    }
    const fields = fieldNodesIn(selectionSet).map(({ name, alias, selectionSet: inside }) => {
      const field = type.getFields()[name.value];
      return {
        nameLength: (alias ?? name).value.length,
        resolve: field?.resolve,
        fields: inside && askedFieldsIn(inside, objectTypeOf(field.type)),
      };
    });
    askedFields.set(selectionSet, fields);
    return fields;
  }

  /** What a field holds. A default value that graphql-js cannot print is an error in the answer and holds nothing. */
  function valueOf(object: unknown, resolve: AskedField['resolve']): unknown {
    try {
      return resolve?.(object, WITH_DEPRECATED, undefined, info);
    } catch {
      return undefined;
    }
  }

  /** Counts these fields for each object: those of a list, a single one, or none. */
  function countObjects(value: unknown, fields: readonly AskedField[]): void {
    const objects: unknown[] = [value ?? []].flat();
    // An empty list costs as much as one object.
    cost += MIN_COST * Math.max(objects.length, 1);
    for (const object of objects) {
      for (const { nameLength, resolve, fields: inside } of fields) {
        if (cost > maxCost) {
          return;
        }
        const fieldValue = valueOf(object, resolve);
        cost += Math.max(MIN_COST, nameLength + (typeof fieldValue === 'string' ? fieldValue.length : 0));
        if (inside) {
          countObjects(fieldValue, inside);
        }
      }
    }
  }

  /** What `__type` asks for. A name in a variable is not known yet and counts as every type. */
  function typesOf(node: FieldNode): unknown {
    const name = node.arguments?.[0]?.value;
    return name?.kind === Kind.STRING ? schema.getType(name.value) : Object.values(schema.getTypeMap());
  }

  /** Finds the introspections. The other fields have limits of their own and cost nothing here. */
  function countIntrospections(selections: SelectionSetNode): void {
    for (const node of fieldNodesIn(selections)) {
      if (cost > maxCost) {
        return;
      }
      if (!node.selectionSet) {
        continue;
      }
      if (node.name.value === '__schema') {
        countObjects(schema, askedFieldsIn(node.selectionSet, schemaType));
      } else if (node.name.value === '__type') {
        countObjects(typesOf(node), askedFieldsIn(node.selectionSet, typeType));
      } else {
        countIntrospections(node.selectionSet);
      }
    }
  }

  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition.selectionSet);
    }
  }
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      countIntrospections(definition.selectionSet);
    }
  }
  return cost;
}

/** What tools send to read a schema, with every option. */
const fullIntrospection = parse(
  getIntrospectionQuery({
    descriptions: true,
    specifiedByUrl: true,
    directiveIsRepeatable: true,
    schemaDescription: true,
    inputValueDeprecation: true,
    experimentalDirectiveDeprecation: true,
    oneOf: true,
  }),
);

const limits = new WeakMap<GraphQLSchema, number>();

function limitFor(schema: GraphQLSchema): number {
  const known = limits.get(schema);
  if (known !== undefined) {
    return known;
  }
  const limit = Math.ceil(MAX_FULL_INTROSPECTIONS * introspectionCost(schema, fullIntrospection));
  limits.set(schema, limit);
  return limit;
}

/**
 * The error when a document that is valid otherwise asks for too much of the schema. It may
 * ask for the whole schema and half as much again, so the limit grows with the schema.
 */
export function introspectionCostError(schema: GraphQLSchema, document: DocumentNode): GraphQLError | undefined {
  const limit = limitFor(schema);
  if (introspectionCost(schema, document, limit) <= limit) {
    return undefined;
  }
  return new GraphQLError(`Introspection cost limit of ${limit} exceeded`, {
    extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
  });
}
