import { GraphQLError } from 'graphql';
import { AppWorkoutError } from '../../../services/public-api/workouts';

export function appWorkoutGraphError(error: AppWorkoutError): GraphQLError {
  const resolveCode = () => {
    if (error.status === 404) {
      return 'NOT_FOUND' as const;
    }
    if (error.status === 409) {
      return 'CONFLICT' as const;
    }
    return 'BAD_USER_INPUT' as const;
  };
  return new GraphQLError(error.message, {
    extensions: {
      code: resolveCode(),
      ...(error.reason ? { reason: error.reason } : {}),
    },
  });
}
