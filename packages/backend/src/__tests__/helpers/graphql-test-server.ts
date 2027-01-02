import { createServer } from 'node:http';
import { WebSocket, type RawData, type WebSocketServer } from 'ws';
import { createYogaInstance } from '../../graphql/yoga';
import { resetAnonConnectionCapRegistry } from '../../websocket/connection-cap';
import { setupWebSocketServer } from '../../websocket/setup';

export type AnsweredError = { message: string; path?: unknown; extensions?: Record<string, unknown> };
export type Frame = { type: string; payload?: { errors?: AnsweredError[] } | AnsweredError[] };

/** The errors of a `next` frame and of an `error` frame, which holds nothing else. */
export function answeredErrors(frames: Frame[]): AnsweredError[] {
  return frames.flatMap(({ payload }) => (Array.isArray(payload) ? payload : (payload?.errors ?? [])));
}

export function decodeFrame(raw: RawData): Frame {
  return JSON.parse((raw as Buffer).toString('utf8')) as Frame;
}

/** The backend's own HTTP and socket handlers for `/graphql`, on a free port. */
export class GraphqlTestServer {
  readonly #httpServer = createServer();
  readonly #pingInterval: NodeJS.Timeout;
  readonly webSocketServer: WebSocketServer;
  host = '';

  constructor() {
    const yoga = createYogaInstance();
    this.#httpServer.on('request', (req, res) => void yoga.handle(req, res));
    const { wss, pingInterval } = setupWebSocketServer(this.#httpServer);
    this.webSocketServer = wss;
    this.#pingInterval = pingInterval;
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.#httpServer.listen(0, '127.0.0.1', resolve));
    const address = this.#httpServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Test server has no TCP port');
    }
    this.host = `127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    clearInterval(this.#pingInterval);
    for (const client of this.webSocketServer.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => this.webSocketServer.close(() => resolve()));
    await new Promise<void>((resolve) => this.#httpServer.close(() => resolve()));
    resetAnonConnectionCapRegistry();
  }

  /** A socket that connects and asks for one operation. */
  openSocket(query: string, variables?: unknown): WebSocket {
    const socket = new WebSocket(`ws://${this.host}/graphql`, 'graphql-transport-ws');
    socket.once('open', () => socket.send(JSON.stringify({ type: 'connection_init' })));
    socket.on('message', (raw) => {
      if (decodeFrame(raw).type === 'connection_ack') {
        socket.send(JSON.stringify({ id: '1', type: 'subscribe', payload: { query, variables } }));
      }
    });
    return socket;
  }

  /** Runs one operation and returns every frame up to the one that ends it. */
  runOnSocket(query: string, variables?: unknown): Promise<Frame[]> {
    return new Promise((resolve, reject) => {
      const frames: Frame[] = [];
      const socket = this.openSocket(query, variables);
      socket.once('error', reject);
      socket.on('message', (raw) => {
        const frame = decodeFrame(raw);
        if (frame.type === 'next' || frame.type === 'error') {
          frames.push(frame);
        }
        if (frame.type === 'complete' || frame.type === 'error') {
          socket.terminate();
          resolve(frames);
        }
      });
    });
  }

  async runOnHttp(query: string, variables?: unknown): Promise<{ status: number; errors: AnsweredError[] }> {
    const response = await fetch(`http://${this.host}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const answer = (await response.json()) as { errors: AnsweredError[] };
    return { status: response.status, errors: answer.errors };
  }
}
