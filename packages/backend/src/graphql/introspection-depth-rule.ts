import {
  GraphQLError,
  Kind,
  type ASTVisitor,
  type FragmentDefinitionNode,
  type SelectionNode,
  type ValidationContext,
} from 'graphql';

// The numbers and names of graphql-js's `MaxIntrospectionDepthRule`.
const MAX_LISTS_DEPTH = 3;
const LIST_FIELDS: ReadonlySet<string> = new Set(['fields', 'interfaces', 'possibleTypes', 'inputFields']);

/**
 * The limit on an introspection's depth. In a document without fragment cycles it
 * gives the errors of graphql-js's `MaxIntrospectionDepthRule`.
 */
export function introspectionDepthRule(context: ValidationContext): ASTVisitor {
  const depthOfFragments = new Map<string, number>();

  function depthOfFragment(name: string): number {
    const counted = depthOfFragments.get(name);
    if (counted !== undefined) {
      return counted;
    }
    // Stands while the fragment is counted. Only a cycle reads it, and another rule refuses those.
    depthOfFragments.set(name, 0);
    const fragment = context.getFragment(name);
    const depth = fragment ? listsDepth(fragment) : 0;
    depthOfFragments.set(name, depth);
    return depth;
  }

  /** How many list fields are inside each other, at most. */
  function listsDepth(node: SelectionNode | FragmentDefinitionNode): number {
    if (node.kind === Kind.FRAGMENT_SPREAD) {
      return depthOfFragment(node.name.value);
    }
    let depth = 0;
    for (const selection of node.selectionSet?.selections ?? []) {
      depth = Math.max(depth, listsDepth(selection));
    }
    return node.kind === Kind.FIELD && LIST_FIELDS.has(node.name.value) ? depth + 1 : depth;
  }

  return {
    Field(node) {
      const isIntrospection = node.name.value === '__schema' || node.name.value === '__type';
      if (!isIntrospection || listsDepth(node) < MAX_LISTS_DEPTH) {
        return undefined;
      }
      context.reportError(new GraphQLError('Maximum introspection depth exceeded', { nodes: [node] }));
      return false;
    },
  };
}
