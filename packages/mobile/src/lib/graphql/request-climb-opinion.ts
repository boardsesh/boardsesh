import {
  GET_MY_CLIMB_OPINION,
  type GetMyClimbOpinionQueryResponse,
  type GetMyClimbOpinionQueryVariables,
} from '@boardsesh/graphql/operations';
import type { GraphQLFetch } from '@boardsesh/offline-sync';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';

/** Old APIs may lack the row revision, or the entire opinion query. Retry
 * only a rejected selection and only under the original credentials.
 */
export async function requestClimbOpinion(fetch: GraphQLFetch, key: GetMyClimbOpinionQueryVariables) {
  const generation = captureAuthCredentialGeneration();
  try {
    const response = await fetch<GetMyClimbOpinionQueryResponse>(GET_MY_CLIMB_OPINION, key);
    return response.getMyClimbOpinion;
  } catch (error) {
    const errors = (error as { response?: { errors?: { message?: string }[] } } | null)?.response?.errors;
    if (errors?.some(({ message }) => message?.includes('Cannot query field "getMyClimbOpinion"'))) {
      return null;
    }
    if (
      !errors?.some(({ message }) => message?.includes('Cannot query field "updatedAt" on type "ClimbOpinion"')) ||
      !isAuthCredentialGenerationCurrent(generation)
    ) {
      throw error;
    }
    const legacy = GET_MY_CLIMB_OPINION.replace(/\bupdatedAt\b/, '');
    const response = await fetch<GetMyClimbOpinionQueryResponse>(legacy, key);
    return response.getMyClimbOpinion;
  }
}
