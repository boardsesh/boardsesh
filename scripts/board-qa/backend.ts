import WebSocket from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import type { Socket } from 'node:net';
import { Kind, parse } from 'graphql';
import { getAuroraBluetoothPacket } from '../../packages/shared/ble-protocol/src/aurora';
import { getMoonboardBluetoothPacket } from '../../packages/shared/ble-protocol/src/moonboard';
import { getLedPlacements } from '../../packages/board-constants/src/led-placements';
import { KEEP_ALIVE_MS } from '../../packages/shared/graphql-client/src/constants';
import { record, string, type Board, type CatalogClimb, type Led, type QaConfig } from './config';
import { canonical, Evidence, QaFailure, requireRunning, runAbortSignal } from './evidence';

const CLIMB_FIELDS = 'climbUuid name angle mirrored sentByUserId seq sentAt';
export type Presence = {
  climbUuid: string;
  angle: number | null;
  mirrored: boolean | null;
  sentByUserId: string | null;
  seq: number;
  sentAt: string;
};
export type Snapshot = { holder: { userId: string | null } | null; recent: Presence[]; history: Presence[] };
export const QA_QUERIES = {
  profile: 'query QaProfile { profile { id displayName avatarUrl } }',
  board:
    'query QaBoard($slug: String!) { boardBySlug(slug: $slug) { uuid boardId boardType gymUuid layoutId sizeId setIds angle } }',
  climbs:
    'query QaClimbs($input: ClimbSearchInput!) { searchClimbs(input: $input) { climbs { uuid name frames framesCount } } }',
  climb:
    'query QaClimb($boardName: String!, $layoutId: Int!, $sizeId: Int!, $setIds: String!, $angle: Int!, $climbUuid: ID!) { climb(boardName: $boardName, layoutId: $layoutId, sizeId: $sizeId, setIds: $setIds, angle: $angle, climbUuid: $climbUuid) { uuid name frames framesCount } }',
  wall: `query QaWall($boardId: Int!, $boardUuid: ID!) {
    holder: boardConnection(boardId: $boardId, boardUuid: $boardUuid) { userId }
    recent: boardRecentClimbs(boardId: $boardId, boardUuid: $boardUuid) { ${CLIMB_FIELDS} }
    durable: boardHistoryPage(boardId: $boardId, boardUuid: $boardUuid, limit: 100) { entries { ${CLIMB_FIELDS} } }
  }`,
  session:
    'query QaSession($id: ID!) { session(sessionId: $id) { id boardPath users { userId username avatarUrl connectionState } } sessionStatus(sessionId: $id) }',
} as const;
export const QA_SUBSCRIPTION = `subscription QaWallEvents($boardId: Int!, $boardUuid: ID!) {
  boardNowPlaying(boardId: $boardId, boardUuid: $boardUuid) {
    __typename
    ... on BoardClimbSet { climb { ${CLIMB_FIELDS} } }
    ... on BoardConnectionChanged { seq holder { userId } }
    ... on BoardClimbCleared { seq climbUuid clearedAt }
    ... on BoardHistoryUpdated { seq }
  }
}`;

export function requireReadOnlyQuery(query: string): void {
  const operations = parse(query).definitions.filter((definition) => definition.kind === Kind.OPERATION_DEFINITION);
  if (operations.length !== 1 || operations[0].operation !== 'query') {
    throw new Error('QA observers require exactly one query, never a mutation');
  }
}

// Independent wire decoder: golden tests pin manufacturer positions and RGB
// quantization, rather than comparing the app encoder with its own output.
export function decodePacket(packet: Uint8Array, moonboard: boolean): Led[] {
  if (!packet.length) {
    throw new Error('Empty transport payload is not a clear');
  }
  if (moonboard) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(packet);
    if (!/^l#(?:[SPE]\d+(?:,[SPE]\d+)*)?#$/.test(text)) {
      throw new Error('Expected plain static MoonBoard packet');
    }
    const colors = { S: [0, 255, 0], P: [0, 0, 255], E: [255, 0, 0] };
    const commands = [...text.matchAll(/([SPE])(\d+)/g)].map((match) => {
      const position = Number(match[2]);
      if (!Number.isSafeInteger(position) || position >= 198) {
        throw new Error('MoonBoard position outside Standard geometry');
      }
      const color = colors[match[1] as keyof typeof colors];
      return { position, r: color[0], g: color[1], b: color[2] };
    });
    if (commands.length > 198) {
      throw new Error('MoonBoard payload exceeds Standard geometry');
    }
    return commands;
  }
  const commands: Led[] = [];
  let multipart = false;
  let completed = false;
  for (let offset = 0; offset < packet.length;) {
    const size = packet[offset + 1];
    const command = packet[offset + 4];
    if (
      completed ||
      size < 1 ||
      offset + size + 5 > packet.length ||
      packet[offset] !== 1 ||
      packet[offset + 3] !== 2 ||
      packet[offset + size + 4] !== 3 ||
      ![81, 82, 83, 84].includes(command)
    ) {
      throw new Error('Expected one complete Aurora v3 update');
    }
    let sum = 0;
    for (let index = offset + 4; index < offset + 4 + size; index++) {
      sum = (sum + packet[index]) & 255;
    }
    if ((sum ^ 255) !== packet[offset + 2] || (size - 1) % 3 !== 0) {
      throw new Error('Invalid Aurora payload');
    }
    if (command === 82 || command === 84) {
      if (offset !== 0) {
        throw new Error('Aurora update restarted before completion');
      }
      multipart = command === 82;
    } else if (!multipart) {
      throw new Error('Aurora continuation has no first frame');
    }
    completed = command === 83 || command === 84;
    for (let index = offset + 5; index < offset + size + 4; index += 3) {
      const color = packet[index + 2];
      commands.push({
        position: packet[index] | (packet[index + 1] << 8),
        r: ((color >> 5) & 7) * 36,
        g: ((color >> 2) & 7) * 36,
        b: (color & 3) * 85,
      });
    }
    if (commands.length > 1024) {
      throw new Error('Aurora update exceeds fixture capacity');
    }
    offset += size + 5;
  }
  if (!completed) {
    throw new Error('Aurora update is incomplete');
  }
  return commands;
}

export function requireStaticFrames(frames: string, framesCount: unknown): void {
  if ((framesCount != null && framesCount !== 1) || !/^(?:p[0-9]+r[0-9]+)+$/.test(frames)) {
    throw new QaFailure('Fixture requires one complete static climb frame', 'blocked');
  }
}

function finiteInteger(candidate: unknown, label: string, minimum = 0): number {
  if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < minimum) {
    throw new QaFailure(`Invalid backend ${label}`, 'infrastructure');
  }
  return candidate;
}
export function parseSnapshot(candidate: unknown): Snapshot {
  const result = record(candidate);
  const parsePresence = (entries: unknown): Presence[] => {
    if (!Array.isArray(entries)) {
      throw new QaFailure('Invalid backend presence list', 'infrastructure');
    }
    return entries.map((entry) => {
      const presence = record(entry);
      if (presence.mirrored !== null && typeof presence.mirrored !== 'boolean') {
        throw new QaFailure('Invalid mirrored state', 'infrastructure');
      }
      if (presence.sentByUserId !== null && typeof presence.sentByUserId !== 'string') {
        throw new QaFailure('Invalid sender identity', 'infrastructure');
      }
      return {
        climbUuid: string(presence.climbUuid),
        angle: presence.angle === null ? null : finiteInteger(presence.angle, 'angle'),
        mirrored: presence.mirrored,
        sentByUserId: presence.sentByUserId,
        seq: finiteInteger(presence.seq, 'sequence', 1),
        sentAt: string(presence.sentAt),
      };
    });
  };
  const holder = result.holder === null ? null : record(result.holder);
  if (holder && holder.userId !== null && typeof holder.userId !== 'string') {
    throw new QaFailure('Invalid holder identity', 'infrastructure');
  }
  return {
    holder: holder ? { userId: holder.userId as string | null } : null,
    recent: parsePresence(result.recent),
    history: parsePresence(record(result.durable).entries),
  };
}
export class Backend {
  readonly users = new Map<string, string>();
  readonly profiles = new Map<string, { displayName: string; avatarUrl: string | null }>();
  private tokens = new Map<string, string>();
  private presenceReads: Promise<void> = Promise.resolve();
  private nextPresenceReadAt = 0;
  // All boards share the user's per-operation buckets. Leave half of the
  // 60/min budget for the phone, and never reuse a cached confirmation.
  private async budgetPresenceRead(): Promise<void> {
    const reserved = this.presenceReads.then(async () => {
      requireRunning();
      this.requireHealthyObserver();
      const waitMs = this.nextPresenceReadAt - performance.now();
      if (waitMs > 0) {
        try {
          await delay(waitMs, undefined, { signal: runAbortSignal() });
        } catch (error) {
          requireRunning();
          throw error;
        }
      }
      requireRunning();
      this.requireHealthyObserver();
      this.nextPresenceReadAt = performance.now() + 2_000;
    });
    this.presenceReads = reserved.catch(() => {});
    await reserved;
  }
  private graphqlFailure(errors: unknown): QaFailure {
    const details = (Array.isArray(errors) ? errors : []).map((candidate) => {
      const error = record(candidate);
      const extensions = error.extensions ? record(error.extensions) : {};
      return {
        message: typeof error.message === 'string' ? this.evidence.redact(error.message).slice(0, 512) : null,
        code: typeof extensions.code === 'string' ? extensions.code : null,
        operation: typeof extensions.operation === 'string' ? extensions.operation : null,
        retryAfterSeconds: typeof extensions.retryAfterSeconds === 'number' ? extensions.retryAfterSeconds : null,
      };
    });
    const rateLimited = details.some((error) => error.code === 'RATE_LIMITED');
    return new QaFailure(
      `Backend observer GraphQL ${rateLimited ? 'RATE_LIMITED' : 'request rejected'}: ${this.evidence.redact(JSON.stringify(details))}`,
      rateLimited ? 'blocked' : 'infrastructure',
    );
  }
  private socket?: WebSocket;
  private socketError?: QaFailure;
  private observerFailureHandler?: (error: QaFailure) => void;
  private observerFailureNotified = false;
  private observerCloseInitiator?: 'runner' | 'heartbeat-timeout';
  private ack?: () => void;
  private cancelObserverAck?: () => void;
  private observerKeepalive?: ReturnType<typeof setInterval>;
  private observerPongDeadline?: ReturnType<typeof setTimeout>;
  private observerClosing = false;
  readonly events: Array<{ boardUuid: string; event: Record<string, unknown> }> = [];
  constructor(
    private config: QaConfig,
    private evidence: Evidence,
  ) {}
  setObserverFailureHandler(handler: (error: QaFailure) => void): void {
    this.observerFailureHandler = handler;
    this.notifyObserverFailure();
  }
  private failObserver(error: QaFailure): QaFailure {
    this.socketError ??= error;
    this.cancelObserverAck?.();
    this.notifyObserverFailure();
    return this.socketError;
  }
  private notifyObserverFailure(): void {
    if (!this.socketError || !this.observerFailureHandler || this.observerFailureNotified) {
      return;
    }
    this.observerFailureNotified = true;
    const reportHandlerFailure = (error: unknown) => {
      this.evidence.event('board-observer-failure-handler-error', {
        message: this.evidence.redact(error instanceof Error ? error.message : String(error)).slice(0, 512),
      });
    };
    try {
      void Promise.resolve(this.observerFailureHandler(this.socketError)).catch(reportHandlerFailure);
    } catch (error) {
      reportHandlerFailure(error);
    }
  }
  async signIn(email: string, password: string): Promise<void> {
    this.evidence.secret(password);
    const response = await fetch(new URL('/auth/native/credentials', this.config.backendUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new QaFailure(`Test account authentication rejected (HTTP ${response.status})`, 'blocked');
    }
    const credentials = record(await response.json());
    // /auth/native/revoke signs out the WHOLE account and disables its push
    // devices. Never call it for an observer sharing the phones' accounts.
    if (typeof credentials.refreshToken === 'string') {
      this.evidence.secret(credentials.refreshToken);
    }
    const token = string(credentials.jwt);
    this.evidence.secret(token);
    this.tokens.set(email, token);
    const profile = record((await this.query(QA_QUERIES.profile, {}, email)).profile);
    if (typeof profile.displayName !== 'string' || !profile.displayName.trim()) {
      throw new QaFailure('QA account requires a display name before running session identity checks', 'blocked');
    }
    this.users.set(email, string(profile.id));
    this.profiles.set(email, {
      displayName: profile.displayName,
      avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : null,
    });
  }
  async query(
    query: string,
    variables: Record<string, unknown> = {},
    email = this.config.phones.ios.email,
  ): Promise<Record<string, unknown>> {
    requireReadOnlyQuery(query);
    if (query === QA_QUERIES.wall) {
      await this.budgetPresenceRead();
    }
    const response = await fetch(this.config.backendUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${this.tokens.get(email) ?? ''}` },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new QaFailure(`Backend observer HTTP ${response.status}`, 'infrastructure');
    }
    const payload = record(await response.json());
    if (payload.errors) {
      throw this.graphqlFailure(payload.errors);
    }
    return record(payload.data);
  }
  async catalog(): Promise<Board[]> {
    const boards: Board[] = [];
    for (const fixture of this.config.boards) {
      const selected = record((await this.query(QA_QUERIES.board, { slug: fixture.slug })).boardBySlug);
      if (selected.gymUuid !== 'ef8b823e-8d2e-4840-8218-761369f9c059' || selected.boardType !== fixture.family) {
        throw new QaFailure('Fixture slug does not belong to the approved QA gym', 'blocked');
      }
      const board: Board = {
        ...fixture,
        uuid: string(selected.uuid),
        boardId: finiteInteger(selected.boardId, 'board ID', 1),
        layoutId: finiteInteger(selected.layoutId, 'layout ID', 1),
        sizeId: finiteInteger(selected.sizeId, 'size ID', 1),
        setIds: string(selected.setIds),
        angle: finiteInteger(selected.angle, 'angle'),
        catalog: [],
      };
      if (fixture.family === 'moonboard' && (board.layoutId !== 3 || board.sizeId !== 1)) {
        throw new QaFailure('MoonBoard QA oracle requires the approved 2024 Standard geometry', 'blocked');
      }
      for (const configuredClimb of fixture.climbs) {
        const name = typeof configuredClimb === 'string' ? configuredClimb : configuredClimb.name;
        const expectedUuid = typeof configuredClimb === 'string' ? undefined : configuredClimb.uuid;
        const configuration = {
          boardName: fixture.family,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
          angle: board.angle,
        };
        let candidates: unknown[];
        if (expectedUuid) {
          const response = await this.query(QA_QUERIES.climb, { ...configuration, climbUuid: expectedUuid });
          candidates = response.climb ? [response.climb] : [];
        } else {
          const search = record(
            (await this.query(QA_QUERIES.climbs, { input: { ...configuration, name, pageSize: 50 } })).searchClimbs,
          );
          if (!Array.isArray(search.climbs)) {
            throw new Error('Invalid climb search');
          }
          candidates = search.climbs;
        }
        const matches = candidates
          .map(record)
          .filter(
            (candidate) =>
              (expectedUuid === undefined || candidate.uuid === expectedUuid) &&
              String(candidate.name).toLowerCase().replace(/\s/g, '') === name.toLowerCase().replace(/\s/g, '') &&
              Number(candidate.framesCount ?? 1) === 1,
          );
        if (matches.length > 1) {
          throw new QaFailure(`Ambiguous fixture climb name: ${name}`, 'blocked');
        }
        const climb = matches[0];
        if (!climb) {
          throw new QaFailure(`Pinned static fixture climb missing: ${fixture.family}/${name}`, 'blocked');
        }
        const frames = string(climb.frames);
        requireStaticFrames(frames, climb.framesCount);
        const result =
          fixture.family === 'moonboard'
            ? getMoonboardBluetoothPacket(frames)
            : getAuroraBluetoothPacket(
                frames,
                getLedPlacements(fixture.family, board.layoutId, board.sizeId),
                fixture.family,
                3,
              );
        if (
          result.skippedPositionCount ||
          ('skippedRoleCount' in result && result.skippedRoleCount) ||
          !result.packet.length
        ) {
          throw new QaFailure(`Fixture climb has incompatible holds: ${name}`, 'blocked');
        }
        const catalog: CatalogClimb = {
          uuid: string(climb.uuid),
          name: string(climb.name),
          frames,
          commands: decodePacket(result.packet, fixture.family === 'moonboard'),
          packetBytes: result.packet.length,
        };
        if (!catalog.commands.length) {
          throw new QaFailure('Fixture climb encoded no LEDs', 'blocked');
        }
        board.catalog.push(catalog);
      }
      if (new Set(board.catalog.map((climb) => canonical(climb.commands))).size !== board.catalog.length) {
        throw new Error('Fixture climbs need distinct physical patterns');
      }
      boards.push(board);
    }
    this.evidence.save('catalog.json', boards);
    return boards;
  }
  async snapshot(board: Board): Promise<Snapshot> {
    this.requireHealthyObserver();
    const result = await this.query(QA_QUERIES.wall, { boardId: board.boardId, boardUuid: board.uuid });
    this.requireHealthyObserver();
    return parseSnapshot(result);
  }
  async observe(boards: Board[]): Promise<void> {
    if (this.socket) {
      throw new QaFailure('Board observer already opened; reconnect would hide an evidence gap', 'infrastructure');
    }
    const url = new URL(this.config.backendUrl);
    url.protocol = 'wss:';
    // Match the app client's read-only protocol keepalive. Native control-frame
    // pong is also required by setup.ts/useServer and remains ws-managed.
    const socket = new WebSocket(url, 'graphql-transport-ws', { autoPong: true });
    this.socket = socket;
    const startedAt = Date.now();
    const startedMonotonicAt = performance.now();
    let transport: Socket | undefined;
    let acknowledgedAt: number | undefined;
    let lastMessageAt: number | undefined;
    let lastNativePingAt: number | undefined;
    let lastNativePongAt: number | undefined;
    let lastProtocolPongAt: number | undefined;
    let heartbeatSequence = 0;
    let pendingHeartbeat: number | undefined;
    let pendingHeartbeatSentAt: number | undefined;
    let nextHeartbeatAt = 0;
    const lifecycle = (state: string, details: Record<string, unknown> = {}) => {
      const now = Date.now();
      this.evidence.event('board-observer', {
        state,
        elapsedMs: now - startedAt,
        elapsedMonotonicMs: Math.round(performance.now() - startedMonotonicAt),
        socketReadyState: socket.readyState,
        bufferedAmount: socket.bufferedAmount,
        transportBytesRead: transport?.bytesRead ?? null,
        transportBytesWritten: transport?.bytesWritten ?? null,
        transportReadableBytes: transport?.readableLength ?? null,
        transportWritableBytes: transport?.writableLength ?? null,
        transportNeedsDrain: transport?.writableNeedDrain ?? null,
        transportDestroyed: transport?.destroyed ?? null,
        transportReadyState: transport?.readyState ?? null,
        transportFamily:
          transport?.remoteFamily === 'IPv4' || transport?.remoteFamily === 'IPv6' ? transport.remoteFamily : null,
        pendingHeartbeatSequence: pendingHeartbeat ?? null,
        closeInitiator: this.observerCloseInitiator ?? null,
        acknowledgedAgoMs: acknowledgedAt === undefined ? null : now - acknowledgedAt,
        lastMessageAgoMs: lastMessageAt === undefined ? null : now - lastMessageAt,
        lastNativePingAgoMs: lastNativePingAt === undefined ? null : now - lastNativePingAt,
        lastNativePongAgoMs: lastNativePongAt === undefined ? null : now - lastNativePongAt,
        lastProtocolPongAgoMs: lastProtocolPongAt === undefined ? null : now - lastProtocolPongAt,
        ...details,
      });
    };
    const sendMessage = (
      messageType: string,
      message: Record<string, unknown>,
      details: Record<string, unknown> = {},
    ) => {
      const sentAt = performance.now();
      // ws reports local write completion here; only the matching pong proves
      // that the peer received and processed the protocol ping.
      const complete = (error?: Error) => {
        lifecycle(error ? 'send-error' : 'send-completed', {
          messageType,
          sendElapsedMs: Math.round(performance.now() - sentAt),
          ...(error ? { message: this.evidence.redact(error.message).slice(0, 512) } : {}),
          ...details,
        });
        if (error && !this.observerClosing) {
          this.clearObserverTimers();
          this.failObserver(new QaFailure('Board observer socket send failed', 'infrastructure'));
        }
      };
      try {
        socket.send(JSON.stringify(message), complete);
      } catch (error) {
        complete(error instanceof Error ? error : new Error('Observer send threw'));
      }
    };
    lifecycle('connecting', {
      boardUuids: boards.map((board) => board.uuid),
      protocolKeepaliveMs: KEEP_ALIVE_MS,
      autoPong: true,
    });
    socket.on('upgrade', (response) => {
      transport = response.socket;
      lifecycle('transport-upgraded');
      transport.on('drain', () => lifecycle('transport-drain'));
      transport.on('end', () => lifecycle('transport-ended'));
      transport.on('close', (hadError) => lifecycle('transport-closed', { hadError }));
      transport.on('error', (error) =>
        lifecycle('transport-error', { message: this.evidence.redact(error.message).slice(0, 512) }),
      );
    });
    socket.on('ping', (payload) => {
      lastNativePingAt = Date.now();
      lifecycle('native-ping-received', { payloadBytes: payload.length });
    });
    socket.on('pong', (payload) => {
      lastNativePongAt = Date.now();
      lifecycle('native-pong-received', { payloadBytes: payload.length });
    });
    socket.on('message', (raw) => {
      if (this.observerClosing) {
        return;
      }
      try {
        const bytes = Array.isArray(raw)
          ? Buffer.concat(raw)
          : Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
        const message = record(JSON.parse(bytes.toString('utf8')));
        lastMessageAt = Date.now();
        if (message.type === 'connection_ack') {
          this.ack?.();
        } else if (message.type === 'ping') {
          lifecycle('protocol-ping-received');
          sendMessage('pong', { type: 'pong', ...(message.payload === undefined ? {} : { payload: message.payload }) });
        } else if (message.type === 'pong') {
          lastProtocolPongAt = Date.now();
          const payload = message.payload === undefined ? {} : record(message.payload);
          const expectedSequence = pendingHeartbeat;
          const matched = pendingHeartbeat !== undefined && payload.qaSequence === pendingHeartbeat;
          const roundTripMs =
            matched && pendingHeartbeatSentAt !== undefined
              ? Math.round(performance.now() - pendingHeartbeatSentAt)
              : null;
          if (matched) {
            pendingHeartbeat = undefined;
            pendingHeartbeatSentAt = undefined;
            if (this.observerPongDeadline) {
              clearTimeout(this.observerPongDeadline);
            }
            this.observerPongDeadline = undefined;
          }
          lifecycle('protocol-pong-received', {
            matched,
            receivedSequence:
              typeof payload.qaSequence === 'number' && Number.isSafeInteger(payload.qaSequence)
                ? payload.qaSequence
                : null,
            receivedSequenceType: typeof payload.qaSequence,
            expectedSequence: expectedSequence ?? null,
            roundTripMs,
          });
        } else if (message.type === 'next') {
          const payload = record(message.payload);
          if (payload.errors) {
            throw this.graphqlFailure(payload.errors);
          }
          if (!boards.some((board) => board.uuid === message.id)) {
            throw new Error('Unexpected board subscription identity');
          }
          const event = record(record(payload.data).boardNowPlaying);
          if (
            ![
              'BoardClimbSet',
              'BoardConnectionChanged',
              'BoardClimbCleared',
              'BoardHistoryUpdated',
              'BoardStatsUpdated',
            ].includes(string(event.__typename))
          ) {
            throw new Error('Unknown board event');
          }
          this.events.push({ boardUuid: string(message.id), event });
          this.evidence.event('board-subscription', { boardUuid: message.id, event });
        } else if (message.type === 'error') {
          throw this.graphqlFailure(message.payload);
        } else if (message.type === 'complete') {
          throw new Error('Board subscription ended unexpectedly');
        }
      } catch (error) {
        lifecycle('protocol-failure');
        this.clearObserverTimers();
        this.failObserver(
          error instanceof QaFailure
            ? error
            : new QaFailure('Invalid or rejected board subscription evidence', 'infrastructure'),
        );
      }
    });
    await new Promise<void>((resolveAck, reject) => {
      const timer = setTimeout(() => {
        this.ack = undefined;
        this.cancelObserverAck = undefined;
        lifecycle('acknowledgement-timeout');
        reject(this.failObserver(new QaFailure('Observer connection acknowledgement timed out', 'infrastructure')));
      }, 20_000);
      this.cancelObserverAck = () => {
        clearTimeout(timer);
        this.ack = undefined;
        this.cancelObserverAck = undefined;
        reject(this.socketError ?? new QaFailure('Board observer closed before acknowledgement', 'infrastructure'));
      };
      this.ack = () => {
        if (this.observerClosing) {
          this.cancelObserverAck?.();
          return;
        }
        clearTimeout(timer);
        this.ack = undefined;
        this.cancelObserverAck = undefined;
        acknowledgedAt = Date.now();
        lifecycle('acknowledged');
        nextHeartbeatAt = Date.now() + KEEP_ALIVE_MS;
        this.observerKeepalive = setInterval(() => {
          const lagMs = Math.max(0, Date.now() - nextHeartbeatAt);
          nextHeartbeatAt = Date.now() + KEEP_ALIVE_MS;
          if (socket.readyState !== WebSocket.OPEN || pendingHeartbeat !== undefined) {
            return;
          }
          pendingHeartbeat = ++heartbeatSequence;
          pendingHeartbeatSentAt = performance.now();
          const sequence = pendingHeartbeat;
          const deadlineAt = pendingHeartbeatSentAt + 20_000;
          lifecycle('protocol-ping-sent', { sequence: pendingHeartbeat, eventLoopLagMs: lagMs });
          this.observerPongDeadline = setTimeout(() => {
            this.observerCloseInitiator = 'heartbeat-timeout';
            lifecycle('protocol-pong-timeout', {
              sequence,
              heartbeatAgeMs:
                pendingHeartbeatSentAt === undefined ? null : Math.round(performance.now() - pendingHeartbeatSentAt),
              deadlineLagMs: Math.max(0, Math.round(performance.now() - deadlineAt)),
            });
            this.clearObserverTimers();
            this.failObserver(new QaFailure('Board observer protocol heartbeat response timed out', 'infrastructure'));
            socket.close(1000, 'QA observer heartbeat timeout');
          }, 20_000);
          sendMessage('ping', { type: 'ping', payload: { qaSequence: sequence } }, { sequence });
        }, KEEP_ALIVE_MS);
        resolveAck();
      };
      socket.on('error', (error) => {
        clearTimeout(timer);
        this.ack = undefined;
        this.cancelObserverAck = undefined;
        this.clearObserverTimers();
        lifecycle('error', { message: this.evidence.redact(error.message).slice(0, 512) });
        if (!this.observerClosing) {
          reject(this.failObserver(new QaFailure('Board observer socket failed', 'infrastructure')));
        }
      });
      socket.on('close', (code, reason) => {
        clearTimeout(timer);
        this.ack = undefined;
        this.cancelObserverAck = undefined;
        this.clearObserverTimers();
        const description = this.evidence.redact(reason.toString('utf8')).slice(0, 256);
        lifecycle('closed', {
          code,
          reason: description,
          requestedByRunner: this.observerClosing,
          closeInitiator: this.observerCloseInitiator ?? 'remote',
        });
        if (!this.observerClosing) {
          const failure = new QaFailure(
            `Board observer socket closed (code ${code}, reason ${description || 'none'})`,
            'infrastructure',
          );
          reject(this.failObserver(failure));
        }
      });
      socket.on('open', () => {
        if (this.observerClosing) {
          return;
        }
        lifecycle('opened');
        sendMessage('connection_init', {
          type: 'connection_init',
          payload: {
            clientIdentity: 'boardsesh-local-qa-observer',
          },
        });
      });
    });
    for (const board of boards) {
      this.requireHealthyObserver();
      sendMessage(
        'subscribe',
        {
          id: board.uuid,
          type: 'subscribe',
          payload: { query: QA_SUBSCRIPTION, variables: { boardId: board.boardId, boardUuid: board.uuid } },
        },
        { boardUuid: board.uuid },
      );
    }
    this.requireHealthyObserver();
    lifecycle('subscribed', { boardUuids: boards.map((board) => board.uuid) });
  }
  async session(id: string): Promise<Record<string, unknown> | null> {
    return (await this.query(QA_QUERIES.session, { id })).session as Record<string, unknown> | null;
  }
  close(): void {
    this.observerClosing = true;
    this.observerCloseInitiator ??= 'runner';
    this.cancelObserverAck?.();
    this.cancelObserverAck = undefined;
    this.ack = undefined;
    this.clearObserverTimers();
    this.socket?.close(1000, 'QA observer finished');
    this.tokens.clear();
  }
  private clearObserverTimers(): void {
    if (this.observerKeepalive) {
      clearInterval(this.observerKeepalive);
    }
    if (this.observerPongDeadline) {
      clearTimeout(this.observerPongDeadline);
    }
    this.observerKeepalive = undefined;
    this.observerPongDeadline = undefined;
  }
  private requireHealthyObserver(): void {
    if (this.socketError) {
      throw this.socketError;
    }
  }
}
