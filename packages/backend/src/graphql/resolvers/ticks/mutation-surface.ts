import { GraphQLError } from 'graphql';

export class TickMutationSurfaceChangedError extends Error {}

export async function retryTickMutationOnChangedSurface<T>(operation: () => Promise<T>): Promise<T> {
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof TickMutationSurfaceChangedError)) {
        throw error;
      }
      if (attempt === maxAttempts) {
        throw new GraphQLError('The tick or board changed while saving. Please try again.', {
          extensions: { code: 'TICK_CHANGED_RETRY' },
        });
      }
    }
  }
  throw new GraphQLError('The tick or board changed while saving. Please try again.', {
    extensions: { code: 'TICK_CHANGED_RETRY' },
  });
}
