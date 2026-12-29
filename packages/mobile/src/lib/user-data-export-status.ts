import type { BoardName, UserDataExportStatus } from '@boardsesh/shared-schema';
import {
  GET_USER_DATA_EXPORT,
  type GetUserDataExportResponse,
  type GetUserDataExportVariables,
} from '@boardsesh/graphql/operations/user-data-export';
import { onlineManager } from '@tanstack/react-query';
import { isAuthCredentialGenerationCurrent } from './auth-store';
import { getHttpClient } from './graphql/client';
import { UserDataExportActionError } from './user-data-export-action';

/** While an export is made, ask again this often. */
export const USER_DATA_EXPORT_POLL_MS = 5_000;

export function requireCurrentSession(credentialGeneration: number): void {
  if (!isAuthCredentialGenerationCurrent(credentialGeneration)) {
    throw new UserDataExportActionError('session_changed');
  }
  if (!onlineManager.isOnline()) {
    throw new UserDataExportActionError('offline');
  }
}

/** How far the export of this board is, of this week without a period. Never hands over another account's answer. */
export async function fetchUserDataExport(
  credentialGeneration: number,
  boardType: BoardName,
  period: string | null,
): Promise<UserDataExportStatus> {
  requireCurrentSession(credentialGeneration);
  const response = await getHttpClient().request<GetUserDataExportResponse, GetUserDataExportVariables>(
    GET_USER_DATA_EXPORT,
    period ? { boardType, period } : { boardType },
  );
  requireCurrentSession(credentialGeneration);
  return response.userDataExport;
}
