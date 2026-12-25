import { visit, type ASTNode, type DocumentNode, type GraphQLError } from 'graphql';
import { clipForMessage } from '../utils/clip-for-message';

/** What one error holds at most. */
const MAX_ERROR_NODES = 10;
const MAX_MESSAGE_CHARACTERS = 1_000;

/** A node of the copy that is validated, with the client's own node that it stands for. */
type CopiedNode = ASTNode & { readonly original?: ASTNode };

/** A copy of the document without locations. `shortErrors` puts the client's nodes back, which have them. */
export function withoutLocations(document: DocumentNode): DocumentNode {
  return visit(document, {
    enter: (node): CopiedNode => ({ ...node, loc: undefined, original: node }),
  });
}

type PickNodes = (nodes: readonly ASTNode[]) => readonly ASTNode[];

/** The first nodes that an error names. */
export const firstNodes: PickNodes = (nodes) => nodes.slice(0, MAX_ERROR_NODES);

/** The two fields of a conflict. graphql-js names the first one with its subfields, then the second with as many. */
export const conflictingFields: PickNodes = (nodes) => [nodes[0], nodes[nodes.length / 2]];

function shortError(error: GraphQLError, pickNodes: PickNodes): GraphQLError {
  const { message, nodes, extensions, originalError } = error;
  const text = message.length > MAX_MESSAGE_CHARACTERS ? clipForMessage(message, MAX_MESSAGE_CHARACTERS - 1) : message;
  // The class of the error itself, because the engine can have its own copy of graphql-js.
  const SameError = error.constructor as typeof GraphQLError;
  return new SameError(text, {
    nodes: nodes && pickNodes(nodes).map((node: CopiedNode) => node.original ?? node),
    extensions,
    originalError,
  });
}

/** Errors about the copy as short errors about the client's document. */
export function shortErrors(errors: readonly GraphQLError[], pickNodes: PickNodes): GraphQLError[] {
  const result: GraphQLError[] = [];
  // Not `errors.map`: an error made inside it keeps a reference to the whole list.
  for (const error of errors) {
    result.push(shortError(error, pickNodes));
  }
  return result;
}
