import { Kind, parse, print, type DefinitionNode } from 'graphql';

export type SchemaSection = {
  name: string;
  content: string;
  type:
    | 'type'
    | 'input'
    | 'enum'
    | 'query'
    | 'mutation'
    | 'subscription'
    | 'union'
    | 'scalar'
    | 'interface'
    | 'directive';
};

function sectionType(definition: DefinitionNode, name: string): SchemaSection['type'] | undefined {
  switch (definition.kind) {
    case Kind.OBJECT_TYPE_DEFINITION:
    case Kind.OBJECT_TYPE_EXTENSION:
      if (name === 'Query') {
        return 'query';
      }
      if (name === 'Mutation') {
        return 'mutation';
      }
      if (name === 'Subscription') {
        return 'subscription';
      }
      return 'type';
    case Kind.INPUT_OBJECT_TYPE_DEFINITION:
    case Kind.INPUT_OBJECT_TYPE_EXTENSION:
      return 'input';
    case Kind.ENUM_TYPE_DEFINITION:
    case Kind.ENUM_TYPE_EXTENSION:
      return 'enum';
    case Kind.UNION_TYPE_DEFINITION:
    case Kind.UNION_TYPE_EXTENSION:
      return 'union';
    case Kind.SCALAR_TYPE_DEFINITION:
    case Kind.SCALAR_TYPE_EXTENSION:
      return 'scalar';
    case Kind.INTERFACE_TYPE_DEFINITION:
    case Kind.INTERFACE_TYPE_EXTENSION:
      return 'interface';
    case Kind.DIRECTIVE_DEFINITION:
      return 'directive';
    default:
      return undefined;
  }
}

/** Parse modular definitions without losing extensions or quoted braces. */
export function parseSchema(schema: string): SchemaSection[] {
  const sections = new Map<string, SchemaSection>();
  for (const definition of parse(schema).definitions) {
    if (!('name' in definition) || !definition.name) {
      continue;
    }
    const name = definition.name.value;
    const type = sectionType(definition, name);
    if (!type) {
      continue;
    }
    const key = `${type}:${name}`;
    const previous = sections.get(key);
    const content = print(definition);
    sections.set(key, { name, type, content: previous ? `${previous.content}\n\n${content}` : content });
  }
  return [...sections.values()];
}
