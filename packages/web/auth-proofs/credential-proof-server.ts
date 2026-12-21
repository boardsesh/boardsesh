import { createServer } from 'node:http';
import type { createEnvironment } from '../../backend/src/auth/authority/__tests__/environment';
import { handleCurrentStoreWebSignOut } from '../../backend/src/handlers/current-store-web-signout';
import { handleCurrentStoreWebAuth } from '../../backend/src/handlers/current-store-web-auth';
import { handleCurrentStoreNativeTransfer } from '../../backend/src/handlers/current-store-native-transfer';
import {
  NATIVE_TRANSFER_COMMAND_PATH,
  PRE_ENFORCEMENT_NATIVE_TRANSFER_PATH,
} from '@boardsesh/auth-protocol/native-oauth-transfer';
import { handleCurrentStoreWebOAuth } from '../../backend/src/handlers/current-store-web-oauth';

export type TransferControls = {
  nativeTransferRequests: number;
  dropNativeTransferReply: boolean;
  nativeTransferUnavailable: boolean;
};

export async function startCredentialProofServer(
  ownedDatabase: Awaited<ReturnType<typeof createEnvironment>>['database'],
  holder: TransferControls,
) {
  const server = createServer((request, response) => {
    if (request.url === NATIVE_TRANSFER_COMMAND_PATH || request.url === PRE_ENFORCEMENT_NATIVE_TRANSFER_PATH) {
      holder.nativeTransferRequests += 1;
      let database = ownedDatabase;
      if (holder.nativeTransferUnavailable) {
        database = Object.create(ownedDatabase) as typeof ownedDatabase;
        database.transaction = async () => {
          throw new Error('Synthetic private SQL unavailable');
        };
      }
      if (holder.dropNativeTransferReply) {
        holder.dropNativeTransferReply = false;
        response.end = () => {
          response.destroy();
          return response;
        };
      }
      void handleCurrentStoreNativeTransfer(request, response, database).catch(() => {
        response.destroy();
      });
      return;
    }
    const dispatchCredentialRequest = () => {
      if (request.url?.includes('/web-oauth/v1/')) {
        return handleCurrentStoreWebOAuth(request, response, ownedDatabase);
      }
      if (request.url?.endsWith('/signout')) {
        return handleCurrentStoreWebSignOut(request, response, ownedDatabase);
      }
      return handleCurrentStoreWebAuth(request, response, ownedDatabase);
    };
    void dispatchCredentialRequest().catch(() => {
      response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Missing owned server address');
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
