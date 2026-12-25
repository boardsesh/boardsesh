import { UNKNOWN_CLIENT } from '@boardsesh/shared-schema/client-identity';
import type { WebSocket } from 'ws';
import { logRefusedRequest } from '../graphql/refused-request-log';
import { MAX_REQUEST_BYTES } from '../graphql/request-limits';

/** What each socket called itself at connection_init. */
const clientsBySocket = new WeakMap<WebSocket, string>();

export function rememberSocketClient(socket: WebSocket, client: string): void {
  clientsBySocket.set(socket, client);
}

/** `ws` does not report the size, only keeps it, so it is missing if `ws` renames the field. */
function oversizedMessageBytes(socket: WebSocket): number | undefined {
  const { _receiver: receiver } = socket as unknown as { _receiver?: { _totalPayloadLength?: unknown } };
  return typeof receiver?._totalPayloadLength === 'number' ? receiver._totalPayloadLength : undefined;
}

/**
 * Logs a message over the limit in our own line. `ws` has already closed the
 * socket with 1009. Every other error goes on to graphql-ws, so call this after
 * graphql-ws has added its listener.
 */
export function logOversizedMessages(socket: WebSocket): void {
  const otherListeners = socket.listeners('error');
  socket.removeAllListeners('error');
  socket.on('error', (error: Error & { code?: string }) => {
    if (error.code !== 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
      for (const listener of otherListeners) {
        listener.call(socket, error);
      }
      return;
    }
    logRefusedRequest({
      transport: 'ws',
      unit: 'bytes',
      size: oversizedMessageBytes(socket),
      limit: MAX_REQUEST_BYTES,
      client: clientsBySocket.get(socket) ?? UNKNOWN_CLIENT,
    });
  });
}
