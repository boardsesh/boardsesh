import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Evidence, QaFailure } from './evidence';
import * as evidenceModule from './evidence';
import {
  Fixture,
  fixtureStayedIdle,
  parseStatus,
  type FixtureBoard,
  type FixtureRequest,
  type FixtureStatus,
  type FixtureTransport,
} from './fixture';

const BOARD_UUID = 'cd558849-aaf1-4e24-bce5-4a6b22129d49';
const request: FixtureRequest = { action: 'status', requestId: 'poll-1', runId: 'test-run' };
function status(selected: FixtureRequest = request): FixtureStatus {
  const runId = selected.action === 'end' ? '' : (selected.runId ?? '');
  return {
    schemaVersion: 1,
    requestId: selected.requestId,
    ok: true,
    bootId: '0123456789abcdef',
    firmware: 'waveshare-amoled-gym',
    firmwareBuild: 'Oct 31 2026 10:00:00',
    ready: true,
    runId,
    policy: runId ? 'last-connection-wins' : 'concurrent',
    leaseRemainingMs: runId ? 30_000 : 0,
    boards: [
      {
        uuid: BOARD_UUID,
        connections: 0,
        handles: [],
        writes: 0,
        updates: 0,
        rejected: 0,
        sequence: 0,
        connectionHandle: 65535,
        connectionGeneration: 0,
        commands: [],
        angle: 40,
      },
    ],
  };
}
class FakeTransport implements FixtureTransport {
  receive: (line: string) => void = () => undefined;
  failed: (error: Error) => void = () => undefined;
  readonly writes: FixtureRequest[] = [];
  autoReply = true;
  closed = false;
  boardOverrides: Partial<FixtureBoard> = {};
  async open(receive: (line: string) => void, failed: (error: Error) => void): Promise<void> {
    this.receive = receive;
    this.failed = failed;
  }
  write(selected: FixtureRequest): void {
    this.writes.push(selected);
    if (this.autoReply) {
      queueMicrotask(() => this.respond(selected));
    }
  }
  respond(selected = this.writes.at(-1), overrides: Record<string, unknown> = {}): void {
    if (!selected) {
      throw new Error('No pending fake request');
    }
    const snapshot = status(selected);
    Object.assign(snapshot.boards[0], this.boardOverrides);
    if (selected.action === 'auth-drop') {
      snapshot.authDrop = {
        connectionHandle: selected.connectionHandle,
        connectionGeneration: selected.connectionGeneration,
        reason: 5,
        attempted: true,
        gapReturnCode: 0,
        commandAccepted: true,
      };
    }
    this.receive(JSON.stringify({ ...snapshot, ...overrides }));
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}
const directories: string[] = [];
function harness(): { fixture: Fixture; transport: FakeTransport } {
  const directory = mkdtempSync(join(tmpdir(), 'boardsesh-fixture-client-'));
  directories.push(directory);
  const transport = new FakeTransport();
  return { transport, fixture: new Fixture('/dev/unused', 'test-run', new Evidence(directory), { transport }) };
}
afterEach(() => {
  vi.useRealTimers();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('physical fixture evidence validation', () => {
  it('accepts optional active connection metadata and crosschecks its handles', () => {
    const candidate = status();
    Object.assign(candidate.boards[0], {
      connections: 1,
      handles: [8],
      activeConnections: [{ handle: 8, generation: 9 }],
    });
    expect(parseStatus(candidate, { request }).boards[0].activeConnections).toEqual([{ handle: 8, generation: 9 }]);
    expect(parseStatus(status(), { request }).boards[0].activeConnections).toBeUndefined();
  });

  it.each([
    [],
    [{ handle: 9, generation: 1 }],
    [{ handle: 8, generation: 0 }],
    [{ handle: 8, generation: 1.5 }],
    [{ handle: 8 }],
  ])('rejects invalid active connection metadata %j', (...connections) => {
    const candidate = status();
    Object.assign(candidate.boards[0], { connections: 1, handles: [8], activeConnections: connections });
    expect(() => parseStatus(candidate, { request })).toThrow();
  });

  it('rejects duplicated active handles even when the array length matches', () => {
    const candidate = status();
    Object.assign(candidate.boards[0], {
      connections: 2,
      handles: [8, 9],
      activeConnections: [
        { handle: 8, generation: 1 },
        { handle: 8, generation: 2 },
      ],
    });
    expect(() => parseStatus(candidate, { request })).toThrow('active connection/handle');
  });
  it('accepts owner status, complete clear payloads, and non-acquiring doctor reads', () => {
    expect(parseStatus(status(), { request }).policy).toBe('last-connection-wins');
    const observe: FixtureRequest = { action: 'status', requestId: 'observe' };
    expect(parseStatus(status(observe), { request: observe }).runId).toBe('');
    expect(parseStatus({ ...status(), requestId: observe.requestId }, { request: observe }).runId).toBe('test-run');
    const completed = status();
    Object.assign(completed.boards[0], {
      updates: 1,
      writes: 3,
      sequence: 1,
      connectionHandle: 8,
      connectionGeneration: 1,
    });
    expect(parseStatus(completed, { request }).boards[0].commands).toEqual([]);
  });

  it.each([
    ['schema', { schemaVersion: 2 }],
    ['request ID', { requestId: 'other' }],
    ['success', { ok: 'true' }],
    ['firmware', { firmware: 'waveshare-amoled-216' }],
    ['build', { firmwareBuild: '' }],
    ['boot', { bootId: 'unknown' }],
    ['ready', { ready: 'yes' }],
    ['policy', { policy: 'concurrent' }],
    ['lease', { leaseRemainingMs: 0 }],
    ['long lease', { leaseRemainingMs: 30_001 }],
    ['inventory', { boards: [] }],
  ])('rejects invalid %s metadata', (_name, overrides) => {
    expect(() => parseStatus({ ...status(), ...overrides }, { request })).toThrow();
  });

  it('rejects unavailable radio, foreign ownership, reboot, and unreleased ownership', () => {
    expect(() => parseStatus({ ...status(), ready: false }, { request })).toThrow('not ready');
    expect(() => parseStatus({ ...status(), runId: 'other-run' }, { request })).toThrow('ownership');
    expect(() => parseStatus(status(), { request, bootId: '1111111111111111' })).toThrow('rebooted');
    expect(() => parseStatus(status(), { request: { ...request, action: 'end' } })).toThrow('not released');
    expect(() => parseStatus({ ...status(), ok: false, error: 'Fixture is busy' }, { request })).toThrow('busy');
  });

  const badBoards: Array<[string, Record<string, unknown>]> = [
    ['negative counter', { writes: -1 }],
    ['fractional counter', { updates: 1.5 }],
    ['unsafe counter', { writes: Number.MAX_SAFE_INTEGER + 1 }],
    ['missing counter', { rejected: undefined }],
    ['UUID', { uuid: 'board-one' }],
    ['handles', { connections: 1, handles: [] }],
    ['repeated handles', { connections: 2, handles: [1, 1] }],
    ['reserved handle', { connections: 1, handles: [65535] }],
    ['phantom sequence', { sequence: 1 }],
    ['phantom payload', { commands: [{ position: 1, r: 0, g: 0, b: 0 }] }],
    [
      'LED channel',
      {
        updates: 1,
        sequence: 1,
        connectionHandle: 1,
        connectionGeneration: 1,
        commands: [{ position: 0, r: 256, g: 0, b: 0 }],
      },
    ],
    [
      'missing LED channel',
      {
        updates: 1,
        sequence: 1,
        connectionHandle: 1,
        connectionGeneration: 1,
        commands: [{ position: 0, r: 0, b: 0 }],
      },
    ],
    ['angle', { angle: 91 }],
    ['connection policy', { policy: 'exclusive' }],
    ['concurrent board during a run', { policy: 'concurrent' }],
  ];
  it.each(badBoards)('rejects invalid %s board evidence', (_name, overrides) => {
    const candidate = status();
    expect(() =>
      parseStatus({ ...candidate, boards: [{ ...candidate.boards[0], ...overrides }] }, { request }),
    ).toThrow();
  });

  it("keeps each board's policy and still reads firmware that reports none", () => {
    const observe: FixtureRequest = { action: 'status', requestId: 'observe' };
    const idle = status(observe);
    const moon = { ...idle.boards[0], uuid: '803099ab-30ae-45e4-82e3-6bb2744af255', policy: 'concurrent' };
    const kilter = { ...idle.boards[0], policy: 'last-connection-wins' };
    expect(
      parseStatus({ ...idle, boards: [kilter, moon] }, { request: observe }).boards.map((board) => board.policy),
    ).toEqual(['last-connection-wins', 'concurrent']);
    expect(parseStatus(idle, { request: observe }).boards[0]).not.toHaveProperty('policy');
    const owned = status();
    expect(
      parseStatus({ ...owned, boards: [{ ...owned.boards[0], policy: 'last-connection-wins' }] }, { request }).boards[0]
        .policy,
    ).toBe('last-connection-wins');
  });

  it('keeps four identities and permits concurrent Quantum writers to alternate during a lease', () => {
    const candidate = status();
    const original = candidate.boards[0];
    for (const suffix of ['1', '2']) {
      candidate.boards.push({ ...original, uuid: BOARD_UUID.slice(0, -1) + suffix });
    }
    const quantum: FixtureBoard = {
      ...original,
      uuid: BOARD_UUID.slice(0, -1) + '3',
      boardType: 'quantum',
      policy: 'concurrent',
      handles: [1, 2, 3, 4],
      connections: 4,
      updates: 1,
      writes: 1,
      sequence: 1,
      connectionHandle: 2,
      connectionGeneration: 2,
      commands: [{ position: 456, r: 0, g: 0, b: 255 }],
      layers: [{ color: 255, diodes: [456] }],
    };
    candidate.boards.push(quantum);
    const previous = parseStatus(candidate, { request });
    expect(previous.boards[3].layers).toEqual(quantum.layers);
    quantum.layers?.push({ color: 0xff0000, diodes: [123] });
    expect(() => parseStatus(candidate, { request, previous })).toThrow('missing Quantum layer LEDs');
    quantum.commands.push({ position: 123, r: 255, g: 0, b: 0 });
    expect(() => parseStatus(candidate, { request, previous })).toThrow('without a completed-update');
    quantum.layers?.push({ color: 0x00ff00, diodes: [123] });
    expect(() => parseStatus(candidate, { request })).toThrow('overlapping Quantum layers');
    quantum.layers?.pop();
    quantum.commands[1].g = 1;
    expect(() => parseStatus(candidate, { request })).toThrow('Quantum layer color mismatch');
    quantum.commands[1].g = 0;
    Object.assign(quantum, { writes: 2, updates: 2, sequence: 2, connectionHandle: 1, connectionGeneration: 1 });
    expect(parseStatus(candidate, { request, previous }).boards[3].layers).toEqual(quantum.layers);
    const active = parseStatus(candidate, { request, previous });
    Object.assign(quantum, {
      updates: 3,
      sequence: 3,
      connectionHandle: 65535,
      connectionGeneration: 0,
      commands: [],
      layers: [],
    });
    expect(parseStatus(candidate, { request, previous: active }).boards[3].commands).toEqual([]);
    Object.assign(original, { handles: [5], connections: 1 });
    expect(() => parseStatus(candidate, { request })).toThrow('excessive');
    candidate.boards.push(original);
    expect(() => parseStatus(candidate, { request })).toThrow('inventory');
  });

  it('accepts only timer-driven removal of unchanged layers or a timed light-all', () => {
    const green = { color: 0x00ff00, diodes: [12] };
    const blue = { color: 0x0000ff, diodes: [13] };
    const before: FixtureBoard = {
      ...status().boards[0],
      boardType: 'quantum',
      layers: [green, blue],
      commands: [
        { position: 12, r: 0, g: 255, b: 0 },
        { position: 13, r: 0, g: 0, b: 255 },
      ],
      writes: 2,
      updates: 2,
      sequence: 2,
      connectionGeneration: 2,
      connectionHandle: 10,
    };
    const after = {
      ...before,
      layers: [blue],
      commands: before.commands.slice(1),
      updates: 3,
      sequence: 3,
      connectionGeneration: 0,
      connectionHandle: 65535,
    };
    expect(fixtureStayedIdle(before, after)).toBe(true);
    expect(fixtureStayedIdle(before, { ...after, connectionGeneration: 1 })).toBe(false);
    expect(fixtureStayedIdle(before, { ...after, layers: [{ ...blue, diodes: [14] }] })).toBe(false);
    expect(fixtureStayedIdle(before, { ...after, updates: 4 })).toBe(false);
    const dark = { ...after, layers: [], commands: [] };
    expect(fixtureStayedIdle({ ...before, layers: [] }, dark)).toBe(true);
    expect(fixtureStayedIdle({ ...before, layers: [], commands: [] }, dark)).toBe(false);
  });

  it('rejects incomplete or contradictory Quantum telemetry', () => {
    const candidate = status();
    const board = candidate.boards[0];
    Object.assign(board, { boardType: 'quantum', policy: 'concurrent' });
    expect(() => parseStatus(candidate, { request })).toThrow('Quantum policy or roster');
    const layer = { color: 0x010203, diodes: [1] };
    board.layers = [layer, layer];
    expect(() => parseStatus(candidate, { request })).toThrow('duplicate Quantum color');
    board.layers = [{ ...layer, diodes: [65536] }];
    expect(() => parseStatus(candidate, { request })).toThrow('Quantum diode');
    board.layers = [layer];
    expect(() => parseStatus(candidate, { request })).toThrow('without a completed update');
    board.layers = [];
    board.policy = 'last-connection-wins';
    expect(() => parseStatus(candidate, { request })).toThrow('Quantum policy or roster');
  });

  it('rejects duplicate identities and handles shared across boards', () => {
    const candidate = status();
    expect(() =>
      parseStatus({ ...candidate, boards: [candidate.boards[0], candidate.boards[0]] }, { request }),
    ).toThrow('duplicate');
    const first = { ...candidate.boards[0], handles: [1], connections: 1 };
    const second = { ...first, uuid: '803099ab-30ae-45e4-82e3-6bb2744af255' };
    expect(() => parseStatus({ ...candidate, boards: [first, second] }, { request })).toThrow('handles');
  });

  it('requires monotonic counters and payload changes tied to completed updates', () => {
    const previous = status();
    Object.assign(previous.boards[0], {
      updates: 1,
      writes: 2,
      sequence: 3,
      connectionHandle: 1,
      connectionGeneration: 2,
      commands: [{ position: 1, r: 255, g: 0, b: 0 }],
    });
    const backwards = structuredClone(previous);
    backwards.boards[0].writes = 1;
    expect(() => parseStatus(backwards, { request, previous })).toThrow('backwards');
    const changed = structuredClone(previous);
    changed.boards[0].commands[0].position = 2;
    expect(() => parseStatus(changed, { request, previous })).toThrow('without a completed-update');
    changed.boards[0].updates = 2;
    expect(() => parseStatus(changed, { request, previous })).toThrow('did not advance');
    changed.boards[0].sequence = 4;
    expect(parseStatus(changed, { request, previous }).boards[0].commands[0].position).toBe(2);
  });
});

describe('one-shot fixture auth-drop', () => {
  it('does not reuse a heartbeat started before confirmation', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.autoReply = false;
    transport.boardOverrides = { connections: 1, handles: [8], activeConnections: [{ handle: 8, generation: 18 }] };
    const heartbeat = fixture.request('status');
    const dropping = fixture.authDrop(BOARD_UUID);
    await vi.waitFor(() => expect(transport.writes).toHaveLength(2));
    transport.respond();
    await heartbeat;
    await vi.waitFor(() => expect(transport.writes).toHaveLength(3));
    expect(transport.writes.at(-1)?.action).toBe('status');
    transport.boardOverrides = { connections: 1, handles: [8], activeConnections: [{ handle: 8, generation: 19 }] };
    transport.respond();
    await vi.waitFor(() => expect(transport.writes.at(-1)?.action).toBe('auth-drop'));
    expect(transport.writes.at(-1)).toMatchObject({ connectionGeneration: 19 });
    transport.respond();
    await dropping;
    transport.autoReply = true;
    await fixture.close();
  });

  it('requires ownership and a fresh single connection, sends its generation once, then releases', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await expect(fixture.authDrop(BOARD_UUID)).rejects.toThrow('owned fixture lease');
    await fixture.start();
    transport.boardOverrides = { connections: 1, handles: [8], activeConnections: [{ handle: 8, generation: 19 }] };
    const result = await fixture.authDrop(BOARD_UUID);
    expect(result).toMatchObject({
      connectionHandle: 8,
      connectionGeneration: 19,
      gapReturnCode: 0,
      commandAccepted: true,
    });
    expect(transport.writes.map((entry) => entry.action)).toEqual(['start', 'status', 'auth-drop']);
    expect(transport.writes.at(-1)).toMatchObject({
      boardUuid: BOARD_UUID,
      connectionHandle: 8,
      connectionGeneration: 19,
    });
    await expect(fixture.authDrop(BOARD_UUID)).rejects.toThrow('already requested');
    await fixture.close();
    expect(transport.writes.filter((entry) => entry.action === 'auth-drop')).toHaveLength(1);
    expect(transport.writes.at(-1)?.action).toBe('end');
  });

  it.each([
    ['old firmware', undefined],
    ['no connection', []],
    [
      'multiple connections',
      [
        { handle: 8, generation: 1 },
        { handle: 9, generation: 2 },
      ],
    ],
  ] as const)('refuses %s without sending a drop', async (_label, activeConnections) => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.boardOverrides = {
      activeConnections: activeConnections ? [...activeConnections] : undefined,
      connections: activeConnections?.length ?? 0,
      handles: activeConnections?.map((connection) => connection.handle) ?? [],
    };
    await expect(fixture.authDrop(BOARD_UUID)).rejects.toThrow();
    await fixture.close();
    expect(transport.writes.some((entry) => entry.action === 'auth-drop' || entry.action === 'drop')).toBe(false);
  });

  it('never retries a rejected native termination and still releases ownership', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.boardOverrides = { connections: 1, handles: [8], activeConnections: [{ handle: 8, generation: 19 }] };
    transport.autoReply = false;
    const dropping = fixture.authDrop(BOARD_UUID);
    const assertion = expect(dropping).rejects.toThrow('native rejected');
    await vi.waitFor(() => expect(transport.writes.at(-1)?.action).toBe('status'));
    transport.respond();
    await vi.waitFor(() => expect(transport.writes.at(-1)?.action).toBe('auth-drop'));
    transport.respond(undefined, {
      ok: false,
      error: 'native rejected',
      authDrop: { attempted: true, gapReturnCode: 3, commandAccepted: false },
    });
    await assertion;
    transport.autoReply = true;
    await expect(fixture.authDrop(BOARD_UUID)).rejects.toThrow('already requested');
    await fixture.close();
    expect(transport.writes.filter((entry) => entry.action === 'auth-drop')).toHaveLength(1);
  });

  it.each([
    { connectionGeneration: 20 },
    { reason: 19 },
    { attempted: false },
    { gapReturnCode: 1 },
    { commandAccepted: false },
  ])('rejects false acceptance evidence %j', (override) => {
    const authRequest: FixtureRequest = {
      action: 'auth-drop',
      requestId: 'drop',
      runId: 'test-run',
      boardUuid: BOARD_UUID,
      connectionHandle: 8,
      connectionGeneration: 19,
    };
    const candidate = {
      ...status(authRequest),
      authDrop: {
        connectionHandle: 8,
        connectionGeneration: 19,
        reason: 5,
        attempted: true,
        gapReturnCode: 0,
        commandAccepted: true,
        ...override,
      },
    };
    expect(() => parseStatus(candidate, { request: authRequest })).toThrow('auth-drop acceptance');
  });
});

describe('single-owner USB request coordination', () => {
  it('coalesces concurrent status reads and does not send a doctor runId', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    transport.autoReply = false;
    const first = fixture.request('status', undefined, true);
    const second = fixture.request('status', undefined, true);
    expect(first).toBe(second);
    await vi.waitFor(() => expect(transport.writes).toHaveLength(1));
    expect(transport.writes[0]).not.toHaveProperty('runId');
    transport.respond();
    await first;
    await fixture.close();
    expect(transport.closed).toBe(true);
    expect(transport.writes.map((entry) => entry.action)).toEqual(['status']);
  });

  it('serializes mutations behind a full snapshot instead of overlapping USB output', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.autoReply = false;
    const reading = fixture.request('status');
    const dropping = fixture.request('drop', BOARD_UUID);
    await vi.waitFor(() => expect(transport.writes).toHaveLength(2));
    expect(transport.writes.at(-1)?.action).toBe('status');
    transport.respond();
    await reading;
    await vi.waitFor(() => expect(transport.writes).toHaveLength(3));
    expect(transport.writes.at(-1)?.action).toBe('drop');
    transport.respond();
    await dropping;
    transport.autoReply = true;
    await fixture.close();
    expect(transport.writes.at(-1)?.action).toBe('end');
  });

  it('coalesces heartbeat with UI polling and schedules the next heartbeat after completion', async () => {
    vi.useFakeTimers();
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.autoReply = false;
    const reading = fixture.request('status');
    await vi.advanceTimersByTimeAsync(5000);
    expect(transport.writes.map((entry) => entry.action)).toEqual(['start', 'status']);
    transport.respond();
    await reading;
    await vi.advanceTimersByTimeAsync(4999);
    expect(transport.writes).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.writes).toHaveLength(3);
    transport.respond();
    await Promise.resolve();
    transport.autoReply = true;
    await fixture.close();
  });

  it('waits the bounded 20-second deadline and ignores a late reply', async () => {
    vi.useFakeTimers();
    const { fixture, transport } = harness();
    await fixture.open();
    transport.autoReply = false;
    const reading = fixture.request('status', undefined, true);
    const assertion = expect(reading).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(19_999);
    expect(transport.writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    transport.respond();
    await fixture.close();
  });

  it('reports malformed telemetry immediately and still attempts owner release', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.autoReply = false;
    const reading = fixture.request('status');
    const assertion = expect(reading).rejects.toThrow('Malformed tagged');
    await vi.waitFor(() => expect(transport.writes).toHaveLength(2));
    transport.receive('{broken');
    await assertion;
    transport.autoReply = true;
    await fixture.close();
    expect(transport.writes.at(-1)?.action).toBe('end');
  });
});

describe('fixture abort safety', () => {
  it('blocks queued and new mutations but permits observation and owned cleanup', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    await fixture.start();
    transport.autoReply = false;
    const pending = fixture.request('status');
    await Promise.resolve();
    const queued = fixture.request('drop', BOARD_UUID);
    const cause = new QaFailure('observer stopped', 'infrastructure');
    const guard = vi.spyOn(evidenceModule, 'requireRunning').mockImplementation(() => {
      throw cause;
    });
    try {
      await expect(fixture.request('start')).rejects.toBe(cause);
      transport.respond();
      await pending;
      await expect(queued).rejects.toBe(cause);
      expect(transport.writes.map((entry) => entry.action)).toEqual(['start', 'status']);
      transport.autoReply = true;
      await fixture.request('status', undefined, true);
      await fixture.close();
      expect(transport.writes.at(-1)?.action).toBe('end');
    } finally {
      guard.mockRestore();
    }
  });
  it('preserves the first transport failure during cleanup noise', async () => {
    const { fixture, transport } = harness();
    await fixture.open();
    const cause = new QaFailure('receiver stopped', 'infrastructure');
    transport.failed(cause);
    transport.failed(new Error('EPIPE'));
    await expect(fixture.request('status')).rejects.toBe(cause);
    await fixture.close();
  });
});
