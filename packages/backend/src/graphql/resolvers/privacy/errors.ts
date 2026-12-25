import { GraphQLError } from 'graphql';

/** The one answer for something missing and something withheld, so neither can be told from the other. */
export function notFound(): never {
  throw new GraphQLError('Not found', { extensions: { code: 'NOT_FOUND' } });
}
