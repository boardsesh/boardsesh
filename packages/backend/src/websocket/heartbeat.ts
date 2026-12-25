import type { WebSocket, WebSocketServer } from 'ws';
import { logger } from '../utils/logger';

/** Ping interval in milliseconds for detecting dead WebSocket connections. */
const WS_PING_INTERVAL_MS = 30_000;

/** WebSocket extended with liveness tracking for ping/pong. */
type AliveWebSocket = {
  isAlive: boolean;
} & WebSocket;

/**
 * Ping/pong heartbeat to detect dead connections.
 * When a client's network drops silently (phone sleep, WiFi switch, tab killed),
 * the TCP connection becomes half-open and onDisconnect never fires.
 * The returned interval pings every client; if it doesn't respond before the next
 * ping, the socket is terminated, which triggers onDisconnect and cleans up Redis state.
 */
export function startHeartbeat(wss: WebSocketServer): NodeJS.Timeout {
  wss.on('connection', (ws: WebSocket) => {
    const aliveWs = ws as AliveWebSocket;
    aliveWs.isAlive = true;
    aliveWs.on('pong', () => {
      aliveWs.isAlive = true;
    });
  });

  return setInterval(() => {
    wss.clients.forEach((ws) => {
      const aliveWs = ws as AliveWebSocket;
      if (!aliveWs.isAlive) {
        if (process.env.NODE_ENV === 'development') {
          logger.info('[WebSocket] Terminating unresponsive connection');
        }
        aliveWs.terminate();
        return;
      }
      aliveWs.isAlive = false;
      aliveWs.ping();
    });
  }, WS_PING_INTERVAL_MS);
}
