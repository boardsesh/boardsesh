import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { QUANTUM_MAX_DIODE_IDS, QUANTUM_MAX_PLAYERS } from '../../packages/shared/quantum-ble-protocol/src/constants';
import type { Board, Family, Led } from './config';
import { record } from './config';
import { Evidence, QaFailure, requireRunning, runFailure } from './evidence';

export type ConnectionPolicy = 'concurrent' | 'last-connection-wins';
export type ActiveConnection = { handle: number; generation: number };
export type AuthDropResult = {
  connectionHandle: number;
  connectionGeneration: number;
  reason: 5;
  attempted: true;
  gapReturnCode: 0;
  commandAccepted: true;
};
export type FixtureBoard = {
  uuid: string;
  boardType?: Family | 'quantum';
  layers?: { color: number; diodes: number[] }[];
  /** Absent on firmware built before each board reported its own policy. */
  policy?: ConnectionPolicy;
  connections: number;
  handles: number[];
  /** Absent on older firmware, which cannot safely target an auth-drop. */
  activeConnections?: ActiveConnection[];
  writes: number;
  updates: number;
  rejected: number;
  sequence: number;
  connectionHandle: number;
  connectionGeneration: number;
  commands: Led[];
  angle: number;
};
export type FixtureStatus = {
  schemaVersion: 1;
  ok: true;
  requestId: string;
  bootId: string;
  runId: string;
  ready: boolean;
  firmware: 'waveshare-amoled-gym';
  firmwareBuild: string;
  policy: ConnectionPolicy;
  leaseRemainingMs: number;
  boards: FixtureBoard[];
  authDrop?: AuthDropResult;
};
/** A disconnected Quantum player can time out while another board is under test. */
export function fixtureStayedIdle(before: FixtureBoard, after: FixtureBoard): boolean {
  if (before.writes !== after.writes) {
    return false;
  }
  if (before.updates === after.updates) {
    return true;
  }
  if (
    before.boardType !== 'quantum' ||
    after.boardType !== 'quantum' ||
    after.connectionHandle !== 65535 ||
    after.connectionGeneration !== 0 ||
    !before.layers ||
    !after.layers ||
    after.updates < before.updates
  ) {
    return false;
  }
  const updates = after.updates - before.updates;
  // A timed light-all has no player layers and expires to a dark wall.
  if (!before.layers.length) {
    return updates === 1 && before.commands.length > 0 && !after.commands.length && !after.layers.length;
  }
  if (updates > before.layers.length - after.layers.length) {
    return false;
  }
  if (!after.layers.length) {
    return after.commands.length === 0;
  }
  // parseBoard has already verified the exact RGB/diode map of every live layer.
  return after.layers.every((layer) =>
    before.layers?.some(
      (previous) =>
        previous.color === layer.color &&
        previous.diodes.length === layer.diodes.length &&
        previous.diodes.every((diode, index) => diode === layer.diodes[index]),
    ),
  );
}

// Account for the optional Quantum radio when checking unrelated writes. A
// missing configured board must still fail instead of disappearing from QA.
export function otherFixtureBoards(before: FixtureStatus, configured: Board[], target: Board): FixtureBoard[] {
  if (
    configured.some(
      (board) => !before.boards.some((actual) => actual.uuid === board.uuid && actual.boardType !== 'quantum'),
    )
  ) {
    throw new QaFailure('Fixture is missing a configured QA board', 'blocked');
  }
  return before.boards.filter((actual) => actual.uuid !== target.uuid);
}

type Action = 'start' | 'status' | 'drop' | 'end';
export type FixtureRequest =
  | { action: Action; requestId: string; runId?: string; boardUuid?: string }
  | {
      action: 'auth-drop';
      requestId: string;
      runId: string;
      boardUuid: string;
      connectionHandle: number;
      connectionGeneration: number;
    };
export interface FixtureTransport {
  open(receive: (line: string) => void, failed: (error: Error) => void): Promise<void>;
  write(request: FixtureRequest): void;
  close(): Promise<void>;
}
type ExpectedReply = { request: FixtureRequest; bootId?: string; previous?: FixtureStatus };
const MAX_RADIO_HANDLES = 4;
const RUN_ID = /^[a-zA-Z0-9_-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function malformed(message: string): never {
  throw new QaFailure(`Invalid fixture QA evidence: ${message}`, 'infrastructure');
}
function integer(candidate: unknown, label: string, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < 0 || candidate > maximum) {
    return malformed(label);
  }
  return candidate;
}
function textField(candidate: unknown, label: string, maximum: number): string {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > maximum) {
    return malformed(label);
  }
  return candidate;
}
function object(candidate: unknown, label: string): Record<string, unknown> {
  try {
    return record(candidate);
  } catch {
    return malformed(label);
  }
}
function decodedCommand(candidate: unknown): Led {
  const command = object(candidate, 'decoded command');
  return {
    position: integer(command.position, 'LED position', 65535),
    r: integer(command.r, 'red channel', 255),
    g: integer(command.g, 'green channel', 255),
    b: integer(command.b, 'blue channel', 255),
  };
}
function connectionPolicy(candidate: unknown, label: string): ConnectionPolicy {
  if (candidate !== 'concurrent' && candidate !== 'last-connection-wins') {
    return malformed(label);
  }
  return candidate;
}
function parseBoard(candidate: unknown): FixtureBoard {
  const board = object(candidate, 'board');
  const uuid = textField(board.uuid, 'board UUID', 36);
  if (!UUID.test(uuid)) {
    malformed('board UUID');
  }
  if (!Array.isArray(board.handles) || board.handles.length > MAX_RADIO_HANDLES) {
    malformed('connection handles');
  }
  const handles = board.handles.map((handle: unknown) => integer(handle, 'connection handle', 65534));
  const connections = integer(board.connections, 'connection count', MAX_RADIO_HANDLES);
  if (handles.length !== connections || new Set(handles).size !== handles.length) {
    malformed('connection/handle mismatch');
  }
  if (!Array.isArray(board.commands) || board.commands.length > 1024) {
    malformed('decoded command count');
  }
  const parsed: FixtureBoard = {
    uuid,
    handles,
    connections,
    writes: integer(board.writes, 'write counter'),
    updates: integer(board.updates, 'completed-update counter'),
    rejected: integer(board.rejected, 'rejected-packet counter'),
    sequence: integer(board.sequence, 'completed sequence'),
    connectionHandle: integer(board.connectionHandle, 'completed writer handle', 65535),
    connectionGeneration: integer(board.connectionGeneration, 'completed writer generation'),
    angle: integer(board.angle, 'board angle', 90),
    commands: board.commands.map(decodedCommand),
  };
  if (board.policy !== undefined) {
    parsed.policy = connectionPolicy(board.policy, 'board connection policy');
  }
  if (board.boardType !== undefined) {
    if (
      board.boardType !== 'kilter' &&
      board.boardType !== 'tension' &&
      board.boardType !== 'moonboard' &&
      board.boardType !== 'quantum'
    ) {
      malformed('board type');
    }
    parsed.boardType = board.boardType;
  }
  if (parsed.boardType === 'quantum') {
    if (parsed.policy !== 'concurrent' || !Array.isArray(board.layers) || board.layers.length > QUANTUM_MAX_PLAYERS) {
      malformed('Quantum policy or roster');
    }
    const colors = new Set<number>();
    parsed.layers = board.layers.map((candidate: unknown) => {
      const layer = object(candidate, 'Quantum layer');
      const color = integer(layer.color, 'Quantum color', 0xffffff);
      if (colors.has(color)) {
        malformed('duplicate Quantum color');
      }
      colors.add(color);
      if (!Array.isArray(layer.diodes) || !layer.diodes.length || layer.diodes.length > QUANTUM_MAX_DIODE_IDS) {
        malformed('Quantum diode count');
      }
      const diodes = layer.diodes.map((diode: unknown) => integer(diode, 'Quantum diode', 65535));
      if (new Set(diodes).size !== diodes.length) {
        malformed('duplicate Quantum diode');
      }
      return { color, diodes };
    });
  }
  if (board.activeConnections !== undefined) {
    if (!Array.isArray(board.activeConnections) || board.activeConnections.length !== handles.length) {
      malformed('active connection count');
    }
    const activeConnections = board.activeConnections.map((candidate: unknown) => {
      const connection = object(candidate, 'active connection');
      const handle = integer(connection.handle, 'active connection handle', 65534);
      const generation = integer(connection.generation, 'active connection generation');
      if (generation === 0) {
        malformed('active connection generation');
      }
      return { handle, generation };
    });
    if (
      new Set(activeConnections.map((connection) => connection.handle)).size !== handles.length ||
      activeConnections.some((connection) => !handles.includes(connection.handle))
    ) {
      malformed('active connection/handle mismatch');
    }
    parsed.activeConnections = activeConnections;
  }
  // Quantum timers can expire a layer without a phone issuing a command.
  const timerUpdate =
    parsed.boardType === 'quantum' && parsed.connectionGeneration === 0 && parsed.connectionHandle === 65535;
  if (parsed.updates === 0) {
    if (
      parsed.sequence !== 0 ||
      parsed.connectionGeneration !== 0 ||
      parsed.connectionHandle !== 65535 ||
      parsed.commands.length ||
      parsed.layers?.length
    ) {
      malformed('payload without a completed update');
    }
  } else if (
    parsed.sequence < parsed.updates ||
    (!timerUpdate && (parsed.connectionGeneration === 0 || parsed.connectionHandle === 65535))
  ) {
    malformed('missing completed-writer evidence');
  }
  if (parsed.layers?.length) {
    const remaining = new Map<number, number>();
    for (const { color, diodes } of parsed.layers) {
      for (const diode of diodes) {
        if (remaining.has(diode)) {
          malformed('overlapping Quantum layers');
        }
        remaining.set(diode, color);
      }
    }
    for (const { position, r, g, b } of parsed.commands) {
      if (remaining.get(position) !== ((r << 16) | (g << 8) | b)) {
        malformed('Quantum layer color mismatch');
      }
      remaining.delete(position);
    }
    if (remaining.size) {
      malformed('missing Quantum layer LEDs');
    }
  }
  return parsed;
}

/** No cast can turn incomplete USB telemetry into passing physical evidence. */
export function parseStatus(candidate: unknown, expected: ExpectedReply): FixtureStatus {
  const reply = object(candidate, 'reply');
  if (reply.schemaVersion !== 1 || reply.requestId !== expected.request.requestId) {
    malformed('schema or request ID');
  }
  if (reply.ok === false) {
    throw new QaFailure(`Fixture QA request rejected: ${textField(reply.error, 'rejection reason', 256)}`, 'blocked');
  }
  if (reply.ok !== true) {
    malformed('success flag');
  }
  if (reply.firmware !== 'waveshare-amoled-gym') {
    malformed('unexpected firmware target');
  }
  const bootId = textField(reply.bootId, 'boot identity', 16);
  if (!/^[0-9a-f]{16}$/i.test(bootId)) {
    malformed('boot identity');
  }
  if (expected.bootId && bootId !== expected.bootId) {
    throw new QaFailure('ESP32 rebooted during the test', 'infrastructure');
  }
  const firmwareBuild = textField(reply.firmwareBuild, 'firmware build identity', 128);
  if (typeof reply.runId !== 'string' || (reply.runId !== '' && !RUN_ID.test(reply.runId))) {
    malformed('run ID');
  }
  const runId = reply.runId;
  if (typeof reply.ready !== 'boolean') {
    malformed('ready flag');
  }
  const leaseRemainingMs = integer(reply.leaseRemainingMs, 'lease duration', 30_000);
  const policy = connectionPolicy(reply.policy, 'connection policy');
  if (policy !== (runId ? 'last-connection-wins' : 'concurrent') || Boolean(runId) !== leaseRemainingMs > 0) {
    malformed('ownership/policy/lease mismatch');
  }
  const { request } = expected;
  if (request.action === 'end') {
    if (runId || policy !== 'concurrent') {
      malformed('QA ownership was not released');
    }
  } else if (request.runId && (runId !== request.runId || policy !== 'last-connection-wins')) {
    throw new QaFailure('Fixture QA ownership changed or expired', 'infrastructure');
  }
  if (!reply.ready && request.action !== 'end') {
    throw new QaFailure('Fixture radio is not ready', 'blocked');
  }
  if (!Array.isArray(reply.boards) || reply.boards.length < 1 || reply.boards.length > 4) {
    malformed('board inventory');
  }
  const boards = reply.boards.map(parseBoard);
  if (runId && boards.some((board) => board.boardType !== 'quantum' && board.policy === 'concurrent')) {
    malformed('concurrent board during a QA run');
  }
  if (new Set(boards.map((board) => board.uuid)).size !== boards.length) {
    malformed('duplicate board UUID');
  }
  const handles = boards.flatMap((board) => board.handles);
  if (new Set(handles).size !== handles.length || handles.length > MAX_RADIO_HANDLES) {
    malformed('shared or excessive radio handles');
  }
  if (expected.previous) {
    const previous = expected.previous;
    if (previous.firmwareBuild !== firmwareBuild) {
      malformed('firmware build changed without a new boot ID');
    }
    if (boards.length !== previous.boards.length) {
      malformed('board inventory changed');
    }
    for (const board of boards) {
      const earlier = previous.boards.find((entry) => entry.uuid === board.uuid);
      if (!earlier || earlier.boardType !== board.boardType) {
        malformed('board inventory changed');
      }
      // Concurrent Quantum phones can alternate writes in either connection order.
      if (
        board.writes < earlier.writes ||
        board.updates < earlier.updates ||
        board.rejected < earlier.rejected ||
        board.sequence < earlier.sequence ||
        (board.boardType !== 'quantum' && board.connectionGeneration < earlier.connectionGeneration)
      ) {
        malformed('counter or writer generation went backwards');
      }
      if (
        board.updates === earlier.updates &&
        (board.sequence !== earlier.sequence ||
          board.connectionGeneration !== earlier.connectionGeneration ||
          board.connectionHandle !== earlier.connectionHandle ||
          JSON.stringify(board.commands) !== JSON.stringify(earlier.commands) ||
          JSON.stringify(board.layers) !== JSON.stringify(earlier.layers))
      ) {
        malformed('completed payload changed without a completed-update increment');
      }
      if (board.updates > earlier.updates && board.sequence <= earlier.sequence) {
        malformed('completed sequence did not advance');
      }
    }
  }
  const snapshot: FixtureStatus = {
    schemaVersion: 1,
    ok: true,
    requestId: request.requestId,
    bootId,
    runId,
    ready: reply.ready,
    firmware: reply.firmware,
    firmwareBuild,
    policy,
    leaseRemainingMs,
    boards,
  };
  if (request.action === 'auth-drop') {
    const result = object(reply.authDrop, 'missing auth-drop result; update fixture firmware');
    if (
      result.connectionHandle !== request.connectionHandle ||
      result.connectionGeneration !== request.connectionGeneration ||
      result.reason !== 5 ||
      result.attempted !== true ||
      result.gapReturnCode !== 0 ||
      result.commandAccepted !== true
    ) {
      malformed('auth-drop acceptance or target identity');
    }
    snapshot.authDrop = {
      connectionHandle: request.connectionHandle,
      connectionGeneration: request.connectionGeneration,
      reason: 5,
      attempted: true,
      gapReturnCode: 0,
      commandAccepted: true,
    };
  }
  return snapshot;
}

export class SerialTransport implements FixtureTransport {
  private child?: ChildProcessWithoutNullStreams;
  private closing = false;
  constructor(
    private port: string,
    private evidence: Evidence,
  ) {}
  async open(receive: (line: string) => void, failed: (error: Error) => void): Promise<void> {
    const child = spawn(
      'uv',
      ['run', '--script', fileURLToPath(new URL('./usb-serial.py', import.meta.url)), '--port', this.port],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.child = child;
    await new Promise<void>((resolveReady, reject) => {
      const fail = (message: string) => {
        if (this.closing) {
          return;
        }
        clearTimeout(timer);
        const error = new QaFailure(message, 'infrastructure');
        failed(error);
        reject(error);
      };
      const timer = setTimeout(() => fail('USB transport did not open; check pyserial and serial ownership'), 30_000);
      child.on('error', () => fail('Cannot start USB transport (uv)'));
      child.stdin.on('error', () => fail('USB transport input pipe failed'));
      child.on('exit', () => fail('USB transport exited'));
      child.stderr.on('data', (chunk: Buffer) => this.evidence.event('serial-transport', chunk.toString()));
      createInterface({ input: child.stdout }).on('line', (line) => {
        try {
          const message = object(JSON.parse(line) as unknown, 'transport message');
          if (typeof message.transportError === 'string') {
            fail(`USB transport failure: ${message.transportError}`);
            return;
          }
          if (message.transportReady === true) {
            clearTimeout(timer);
            resolveReady();
            return;
          }
        } catch {
          /* The reply parser reports malformed tagged telemetry. */
        }
        receive(line);
      });
    });
  }
  write(request: FixtureRequest): void {
    if (
      !this.child ||
      !this.child.stdin.writable ||
      this.child.stdin.destroyed ||
      this.child.exitCode !== null ||
      this.child.signalCode !== null
    ) {
      throw new QaFailure('USB transport is not writable', 'infrastructure');
    }
    this.child.stdin.write(JSON.stringify(request) + '\n');
  }
  async close(): Promise<void> {
    this.closing = true;
    const child = this.child;
    if (!child) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      if (child.exitCode !== null || child.signalCode !== null) {
        clearTimeout(timer);
        resolve();
        return;
      }
      child.stdin.end();
      child.kill('SIGTERM');
    });
    this.child = undefined;
  }
}

export class Fixture {
  private authDropRequested = false;
  private readonly transport: FixtureTransport;
  private readonly pending = new Map<
    string,
    {
      request: FixtureRequest;
      resolve: (snapshot: FixtureStatus) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private heartbeat?: ReturnType<typeof setTimeout>;
  private failure?: Error;
  private owned = false;
  private opened = false;
  private closing = false;
  private latest?: FixtureStatus;
  private tail: Promise<void> = Promise.resolve();
  private readonly statusRequests = new Map<string, Promise<FixtureStatus>>();
  private readonly replyTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  constructor(
    port: string,
    readonly runId: string,
    private evidence: Evidence,
    options: { transport?: FixtureTransport; replyTimeoutMs?: number; heartbeatIntervalMs?: number } = {},
  ) {
    if (!RUN_ID.test(runId)) {
      throw new Error('Invalid fixture QA run ID');
    }
    this.transport = options.transport ?? new SerialTransport(port, evidence);
    this.replyTimeoutMs = options.replyTimeoutMs ?? 20_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 5000;
  }
  async open(): Promise<void> {
    if (this.opened || this.closing) {
      throw new Error('USB transport already opened or closed');
    }
    await this.transport.open(
      (line) => this.receive(line),
      (error) => this.fail(error),
    );
    this.opened = true;
  }
  private fail(error: Error): void {
    this.failure ??= error;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(this.failure);
    }
    this.pending.clear();
  }
  private receive(line: string): void {
    let reply: Record<string, unknown>;
    try {
      reply = object(JSON.parse(line) as unknown, 'reply');
    } catch {
      this.fail(new QaFailure('Malformed tagged USB QA response', 'infrastructure'));
      return;
    }
    if (typeof reply.requestId !== 'string') {
      this.fail(new QaFailure('USB QA response is missing its request ID', 'infrastructure'));
      return;
    }
    const waiting = this.pending.get(reply.requestId);
    if (!waiting) {
      return;
    } // Late responses cannot satisfy another request.
    this.pending.delete(reply.requestId);
    clearTimeout(waiting.timer);
    // Keep GAP rejection/acceptance evidence even when ok:false prevents parsing
    // a successful snapshot. This is a command result, never a phone verdict.
    if (waiting.request.action === 'auth-drop') {
      this.evidence.event('auth-drop-reply', reply);
    }
    try {
      const snapshot = parseStatus(reply, {
        request: waiting.request,
        bootId: this.latest?.bootId,
        previous: this.latest,
      });
      this.latest = snapshot;
      if (waiting.request.action === 'start') {
        this.owned = true;
      }
      if (waiting.request.action === 'end') {
        this.owned = false;
      }
      this.evidence.event('fixture', snapshot);
      waiting.resolve(snapshot);
    } catch (error) {
      waiting.reject(error instanceof Error ? error : new QaFailure('Malformed USB QA response', 'infrastructure'));
    }
  }
  request(action: Action, boardUuid?: string, observeOnly = false): Promise<FixtureStatus> {
    return this.enqueueRequest(action, boardUuid, observeOnly);
  }
  /** Read a fresh target identity and send at most one auth-drop per lease. */
  async authDrop(boardUuid: string): Promise<AuthDropResult> {
    if (!UUID.test(boardUuid)) {
      throw new Error('Auth-drop requires a board UUID');
    }
    if (!this.owned) {
      throw new QaFailure('Auth-drop requires an owned fixture lease', 'blocked');
    }
    // Do not reuse an in-flight heartbeat that began before the operator's
    // confirmation. This read is queued after every earlier USB request.
    const snapshot = await this.enqueueRequest('status', undefined, false, undefined, true);
    const board = snapshot.boards.find((entry) => entry.uuid === boardUuid);
    if (!board) {
      throw new QaFailure('Fixture is missing the selected board', 'blocked');
    }
    if (!board.activeConnections) {
      throw new QaFailure('Auth-drop requires active connection generations; update fixture firmware', 'blocked');
    }
    if (board.activeConnections.length !== 1) {
      throw new QaFailure('Auth-drop requires exactly one active connection on the selected board', 'blocked');
    }
    if (this.authDropRequested) {
      throw new QaFailure('Auth-drop already requested; automatic retries are disabled', 'blocked');
    }
    this.authDropRequested = true;
    const reply = await this.enqueueRequest('auth-drop', boardUuid, false, board.activeConnections[0]);
    if (!reply.authDrop) {
      return malformed('missing auth-drop result');
    }
    return reply.authDrop;
  }
  private enqueueRequest(
    action: Action | 'auth-drop',
    boardUuid?: string,
    observeOnly = false,
    connection?: ActiveConnection,
    freshStatus = false,
  ): Promise<FixtureStatus> {
    if (observeOnly && action !== 'status') {
      return Promise.reject(new Error('Only status may be observe-only'));
    }
    if (action === 'drop' && (!boardUuid || !UUID.test(boardUuid))) {
      return Promise.reject(new Error('Drop requires a board UUID'));
    }
    const requireSafeRequest = () => {
      if (!(action === 'status' && observeOnly) && !(action === 'end' && this.owned)) {
        requireRunning();
      }
    };
    try {
      requireSafeRequest();
    } catch (error) {
      return Promise.reject(error);
    }
    const key = observeOnly ? 'observe' : 'owner';
    const existing = action === 'status' && !freshStatus ? this.statusRequests.get(key) : undefined;
    if (existing) {
      return existing;
    }
    const response = this.tail.then(async () => {
      requireSafeRequest();
      if (!this.opened || (this.closing && action !== 'end')) {
        throw new QaFailure('USB transport is not open', 'infrastructure');
      }
      if (this.failure && action !== 'end') {
        throw this.failure;
      }
      let request: FixtureRequest;
      if (action === 'auth-drop') {
        if (!this.owned || !boardUuid || !connection) {
          throw new QaFailure('Auth-drop requires an owned, identified connection', 'blocked');
        }
        request = {
          action,
          requestId: randomUUID(),
          runId: this.runId,
          boardUuid,
          connectionHandle: connection.handle,
          connectionGeneration: connection.generation,
        };
      } else {
        request = {
          action,
          requestId: randomUUID(),
          ...(observeOnly ? {} : { runId: this.runId }),
          ...(boardUuid ? { boardUuid } : {}),
        };
      }
      return await new Promise<FixtureStatus>((resolveReply, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(request.requestId);
          reject(
            new QaFailure(
              'Fixture QA response timed out; check schemaVersion 1 firmware and USB transport',
              'infrastructure',
            ),
          );
        }, this.replyTimeoutMs);
        this.pending.set(request.requestId, { request, resolve: resolveReply, reject, timer });
        try {
          requireSafeRequest();
          this.transport.write(request);
        } catch (error) {
          clearTimeout(timer);
          this.pending.delete(request.requestId);
          reject(
            this.failure ?? (error instanceof Error ? error : new QaFailure('USB request failed', 'infrastructure')),
          );
        }
      });
    });
    this.tail = response.then(
      () => undefined,
      () => undefined,
    );
    if (action !== 'status' || freshStatus) {
      return response;
    }
    const coalesced = response.finally(() => this.statusRequests.delete(key));
    this.statusRequests.set(key, coalesced);
    return coalesced;
  }
  async start(): Promise<FixtureStatus> {
    if (this.owned || this.heartbeat) {
      throw new Error('Fixture QA run already started');
    }
    const snapshot = await this.request('start');
    this.scheduleHeartbeat();
    return snapshot;
  }
  private scheduleHeartbeat(): void {
    if (this.closing || !this.owned) {
      return;
    }
    this.heartbeat = setTimeout(() => {
      this.heartbeat = undefined;
      void this.request('status').then(
        () => this.scheduleHeartbeat(),
        (error: unknown) => {
          if (error === runFailure()) {
            return;
          }
          this.fail(error instanceof Error ? error : new QaFailure('Fixture heartbeat failed', 'infrastructure'));
        },
      );
    }, this.heartbeatIntervalMs);
  }
  async close(): Promise<void> {
    if (this.closing) {
      return;
    }
    this.closing = true;
    if (this.heartbeat) {
      clearTimeout(this.heartbeat);
    }
    try {
      if (this.owned) {
        await this.request('end');
      }
    } finally {
      await this.transport.close();
      this.opened = false;
      for (const waiting of this.pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new QaFailure('USB transport closed', 'infrastructure'));
      }
      this.pending.clear();
    }
  }
}
