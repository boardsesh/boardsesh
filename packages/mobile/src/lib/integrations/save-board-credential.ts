import type { AuroraBoardName } from '@boardsesh/shared-schema';
import { BoardAccountError, saveAuroraCredential, saveKilterCredentialViaPassword } from '../aurora-credentials';
import type { BoardLinkFailureReason } from './board-link-analytics';

// Kilter uses its password grant; other boards use the Aurora credential endpoint.
export async function saveBoardCredential(input: { boardType: AuroraBoardName; username: string; password: string }) {
  if (input.boardType === 'kilter') {
    await saveKilterCredentialViaPassword({ username: input.username, password: input.password });
    return null;
  }
  return saveAuroraCredential(input);
}

export function failureReasonFor(error: unknown): BoardLinkFailureReason {
  return error instanceof BoardAccountError ? error.code : 'request_failed';
}
