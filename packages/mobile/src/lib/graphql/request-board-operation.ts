import { climbLaterStore } from '@boardsesh/climb-actions';
import { GET_TICKS, SAVE_TICK, UPDATE_TICK, type SaveTickMutationVariables } from '@boardsesh/graphql/operations';
import { graphqlErrorRejectsUnknownInputField } from '@boardsesh/offline-sync';
import { reportHandledError } from '../error-reporting';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { offlineAwareRequest } from './offline-request';

const opinionFields = ['qualityEdited', 'difficultyEdited', 'opinionAt'] as const;

function rejectsSelection(error: unknown, selection: string): boolean {
  const response = (error as { response?: { errors?: { message?: string }[] } } | null)?.response;
  return response?.errors?.some(({ message }) => message?.includes(`Cannot query field ${selection}`)) ?? false;
}

/**
 * A send that went straight to the server is not in SQLite, so the Climb later
 * store cannot work it out from there. Tell it, rather than asking the server
 * for the whole list after every tick.
 */
function noteSavedTick({ input }: SaveTickMutationVariables): void {
  const now = new Date().toISOString();
  try {
    climbLaterStore.noteTick(input, { status: input.status, climbedAt: input.climbedAt ?? now, createdAt: now });
  } catch (error) {
    // The server has the tick. Failing here would tell the climber it was lost.
    reportHandledError(error, { tags: { source: 'climb-later', kind: 'note-tick' } });
  }
}

/** The direct HTTP fallback can hit a rolled-back API just like a queued save.
 * Retry once, only on GraphQL schema rejection before execution, never on a
 * transport failure or a different account. Keep every historical tick field.
 */
export async function requestBoardOperation<TResponse>(document: string, variables?: object): Promise<TResponse> {
  if (document !== GET_TICKS && document !== SAVE_TICK && document !== UPDATE_TICK) {
    return offlineAwareRequest(document, variables);
  }
  const generation = captureAuthCredentialGeneration();
  try {
    const response = await offlineAwareRequest<TResponse>(document, variables);
    if (document === SAVE_TICK && isAuthCredentialGenerationCurrent(generation)) {
      noteSavedTick(variables as SaveTickMutationVariables);
    }
    return response;
  } catch (error) {
    if (!isAuthCredentialGenerationCurrent(generation)) {
      throw error;
    }
    if (document === GET_TICKS && rejectsSelection(error, '"updatedAt" on type "ClimbOpinion"')) {
      return offlineAwareRequest(document.replace(/\bupdatedAt\b/, ''), variables);
    }
    if (document === GET_TICKS && rejectsSelection(error, '"currentOpinion" on type "Tick"')) {
      // Keep the existing field selection in sync as other tick fields evolve.
      return offlineAwareRequest(document.replace(/currentOpinion\s*\{[^{}]*\}/, ''), variables);
    }
    if (
      document === GET_TICKS ||
      !variables ||
      !('input' in variables) ||
      !opinionFields.some((field) => graphqlErrorRejectsUnknownInputField(error, field))
    ) {
      throw error;
    }
    const input = { ...(variables.input as Record<string, unknown>) };
    // Only a pre-opinion schema may omit the angle guard. An API that
    // accepts votes must enforce their original angle.
    if (
      graphqlErrorRejectsUnknownInputField(error, 'qualityEdited') &&
      graphqlErrorRejectsUnknownInputField(error, 'difficultyEdited')
    ) {
      delete input.opinionAngle;
    }
    for (const field of opinionFields) {
      delete input[field];
    }
    return offlineAwareRequest(document, { ...variables, input });
  }
}
