import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import { buildSchema, parse, validate } from 'graphql';
import { typeDefs } from '../../packages/shared-schema/src/schema';
import { JOIN_SESSION, NATIVE_IOS_QUEUE_UPDATES } from '../../packages/shared/graphql/src/operations/queue-session';
import { NATIVE_CAMPAIGN_JOIN_QUERY, replayCampaignSessionResponse } from '../lib/screenshot-campaign-session';
import type { GraphqlFixtureFile } from '../lib/screenshot-fixtures';
import {
  GET_SESSION,
  GET_PROFILE,
  QUEUE_UPDATES_SUBSCRIPTION,
  SESSION_UPDATES_SUBSCRIPTION,
} from '../../packages/mobile/src/lib/graphql/operations';
import { CPP_RECORDING_OWNER_QUERY, createCppWsRecording, type CppRecordingScope } from '../lib/cpp-ws-recording';
import {
  createScreenshotBackend,
  listFixtureFiles,
  readScreenshotFixtureManifest,
  type ScreenshotBackendServer,
} from '../lib/screenshot-backend';

const SESSION = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'memory-only-credential';
const PATH = 'kilter/1/10/1,20/40';
const queueSnapshot = {
  __typename: 'FullSync',
  sequence: 7,
  state: {
    sequence: 7,
    stateHash: 'actual-state-hash',
    stateHashOrdered: 'actual-ordered-hash',
    currentClimbQueueItem: null,
    queue: [
      {
        uuid: 'genuine-queue-item',
        addedBy: ACCOUNT,
        suggested: false,
        climb: {
          uuid: 'genuine-climb',
          setter_username: 'Actual setter',
          name: 'Actual climb',
          frames: 'p1r12',
          framesCount: 1,
          framesPace: 1000,
          angle: 40,
          ascensionist_count: 5,
          difficulty: 15,
          quality_average: 3,
          stars: 3,
          difficulty_error: 0,
          mirrored: false,
          benchmark_difficulty: null,
        },
      },
    ],
  },
};
const scope: CppRecordingScope = {
  accountUserId: ACCOUNT,
  sessionId: SESSION,
  boardUuid: 'primary-board',
  primary: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20], angle: 40 },
};

describe('genuine scoped CPP WS recording', () => {
  const http = createServer();
  const sockets = new WebSocketServer({ server: http });
  const peers = new Set<WebSocket>();
  const received: Array<{
    type: string;
    payload?: { query?: string; variables?: Record<string, unknown>; authToken?: string };
  }> = [];
  let origin: string;
  let owner: {
    sessionStatus: string;
    profile: { id: string; displayName: string; avatarUrl: null };
    mySessions: Array<{ id: string; boardPath: string; createdByUserId: string; isPublic: boolean; isActive: boolean }>;
    board: {
      uuid: string;
      ownerId: string;
      boardType: string;
      layoutId: number;
      sizeId: number;
      setIds: string;
      angle: number;
    };
  };
  let bridge: ReturnType<typeof createCppWsRecording> | undefined;
  let recorder: ScreenshotBackendServer | undefined;
  let recordingDir: string | undefined;
  let joinOverride: { id?: string; boardPath?: string; isPublic?: boolean } | undefined;
  let presenceFailure: 'error' | 'public' | undefined;
  const persist = vi.fn();
  const request = vi.fn<typeof fetch>();
  const diagnosticLog = vi.fn<(line: string) => void>();
  beforeEach(async () => {
    received.splice(0);
    persist.mockReset();
    request.mockReset();
    diagnosticLog.mockReset();
    joinOverride = undefined;
    presenceFailure = undefined;
    owner = {
      sessionStatus: 'active',
      profile: { id: ACCOUNT, displayName: 'Actual account name', avatarUrl: null },
      mySessions: [{ id: SESSION, boardPath: PATH, createdByUserId: ACCOUNT, isPublic: false, isActive: false }],
      board: {
        uuid: 'primary-board',
        ownerId: ACCOUNT,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '20,1',
        angle: 40,
      },
    };
    request.mockImplementation(async () => new Response(JSON.stringify({ data: owner })));
    sockets.on('connection', (socket) => {
      peers.add(socket);
      socket.on('close', () => peers.delete(socket));
      socket.on('message', (bytes) => {
        const resolveText = () => {
          if (Array.isArray(bytes)) {
            return Buffer.concat(bytes);
          }
          if (Buffer.isBuffer(bytes)) {
            return bytes;
          }
          return Buffer.from(bytes);
        };
        const text = resolveText();
        const frame = JSON.parse(text.toString('utf8')) as {
          id?: string;
          type: string;
          payload?: { query?: string; variables?: Record<string, unknown>; authToken?: string };
        };
        received.push(frame);
        if (frame.type === 'connection_init') {
          socket.send(JSON.stringify({ type: 'connection_ack' }));
        } else if (frame.type === 'subscribe') {
          if (frame.id === 'presence' && presenceFailure === 'error') {
            socket.send(
              JSON.stringify({
                id: frame.id,
                type: 'error',
                payload: [
                  {
                    message: 'SECRET server body',
                    extensions: { code: 'UNSAFE_SECRET', authToken: TOKEN, url: 'https://secret.example' },
                  },
                ],
              }),
            );
            return;
          }
          let data: unknown;
          if (frame.payload?.query === NATIVE_CAMPAIGN_JOIN_QUERY) {
            data = { joinSession: { id: SESSION, clientId: 'actual-client' } };
          } else if (frame.payload?.query === JOIN_SESSION) {
            data = {
              joinSession: {
                id: SESSION,
                clientId: 'actual-client',
                boardPath: PATH,
                isPublic: false,
                users: [{ id: ACCOUNT, username: owner.profile.displayName }],
                queueState: { queue: [{ uuid: 'genuine-queue-item' }] },
                ...(frame.id !== 'presence' ? joinOverride : {}),
                ...(frame.id === 'presence' && presenceFailure === 'public' ? { isPublic: true } : {}),
              },
            };
          } else if ([QUEUE_UPDATES_SUBSCRIPTION, NATIVE_IOS_QUEUE_UPDATES].includes(frame.payload?.query ?? '')) {
            data = { queueUpdates: queueSnapshot };
          } else {
            data = {
              sessionUpdates: {
                __typename: 'SessionRosterSnapshot',
                users: [{ id: ACCOUNT, username: owner.profile.displayName }],
              },
            };
          }
          socket.send(JSON.stringify({ id: frame.id, type: 'next', payload: { data } }));
          if ([JOIN_SESSION, NATIVE_CAMPAIGN_JOIN_QUERY].includes(frame.payload?.query ?? '')) {
            socket.send(JSON.stringify({ id: frame.id, type: 'complete' }));
          }
        }
      });
    });
    http.on('request', (incoming, outgoing) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) {
          chunks.push(Buffer.from(chunk));
        }
        const operation = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string };
        const resolveData = () => {
          if (operation.query === CPP_RECORDING_OWNER_QUERY) {
            return owner;
          }
          if (operation.query === GET_PROFILE) {
            return {
              profile: {
                ...owner.profile,
                email: 'shots@example.test',
              },
            };
          }
          return {
            session: peers.size
              ? {
                  id: SESSION,
                  boardPath: PATH,
                  isPublic: false,
                  users: [
                    {
                      id: ACCOUNT,
                      username: owner.profile.displayName,
                    },
                  ],
                }
              : null,
          };
        };
        const data = resolveData();
        outgoing.writeHead(200, { 'content-type': 'application/json' });
        outgoing.end(JSON.stringify({ data }));
      })();
    });
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (!address || typeof address === 'string') {
      throw new Error('Missing test upstream');
    }
    origin = `http://127.0.0.1:${address.port}`;
    bridge = createCppWsRecording({
      upstreamUrl: origin,
      scope: () => scope,
      authorizeToken: (token) => token === TOKEN,
      persist,
      request,
      log: diagnosticLog,
    });
  });
  afterEach(async () => {
    await recorder?.close();
    recorder = undefined;
    bridge?.close();
    for (const socket of peers) {
      socket.terminate();
    }
    await vi.waitFor(() => expect(peers.size).toBe(0));
    sockets.removeAllListeners('connection');
    http.removeAllListeners('request');
    await new Promise<void>((resolve) => http.close(() => resolve()));
    if (recordingDir) {
      rmSync(recordingDir, { recursive: true, force: true });
    }
    recordingDir = undefined;
    vi.unstubAllEnvs();
  });

  it('validates the actual read-only ownership document against the backend schema', () => {
    expect(validate(buildSchema(typeDefs.join('\n')), parse(CPP_RECORDING_OWNER_QUERY))).toEqual([]);
  });

  it('wakes a dormant private preview through a genuine join and keeps exactly one real connection alive', async () => {
    await bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN);
    expect(peers.size).toBe(1);
    expect(received[0]).toMatchObject({ type: 'connection_init', payload: { authToken: TOKEN } });
    const presence = received.find((frame) => frame.type === 'subscribe');
    expect(presence?.payload?.variables).toEqual({
      sessionId: SESSION,
      boardPath: PATH,
      username: 'Actual account name',
      avatarUrl: null,
    });
    expect(persist).not.toHaveBeenCalled();
    expect(request.mock.calls[0][1]).toMatchObject({
      redirect: 'error',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    bridge!.close();
    await vi.waitFor(() => expect(peers.size).toBe(0));
  });

  it('relays real native JOIN and both initial snapshots and retains presence after local completion', async () => {
    const frames: unknown[] = [];
    await bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN);
    const joined = await bridge!.subscribe(
      'native-join',
      {
        query: JOIN_SESSION,
        variables: { sessionId: SESSION, boardPath: PATH, username: owner.profile.displayName, avatarUrl: null },
      },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    joined?.();
    const queue = await bridge!.subscribe(
      'native-queue',
      { query: QUEUE_UPDATES_SUBSCRIPTION, variables: { sessionId: SESSION } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    const roster = await bridge!.subscribe(
      'native-roster',
      { query: SESSION_UPDATES_SUBSCRIPTION, variables: { sessionId: SESSION } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(3));
    expect(frames).toContainEqual({
      id: 'native-queue',
      type: 'next',
      payload: {
        data: { queueUpdates: queueSnapshot },
      },
    });
    expect(peers.size).toBe(1);
    queue?.();
    roster?.();
    expect(peers.size).toBe(1);
    expect(JSON.stringify(persist.mock.calls)).not.toContain(TOKEN);
    expect(
      received
        .filter((frame) => frame.type === 'subscribe')
        .every((frame) => !Object.hasOwn(frame.payload?.variables ?? {}, 'initialQueue')),
    ).toBe(true);
  });

  it.each(['owner', 'private', 'board', 'geometry', 'ended', 'profile'])(
    'refuses %s scope changes before joining',
    async (changed) => {
      if (changed === 'owner') {
        owner.mySessions[0].createdByUserId = 'other-account';
      }
      if (changed === 'private') {
        owner.mySessions[0].isPublic = true;
      }
      if (changed === 'board') {
        owner.board.uuid = 'other-board';
      }
      if (changed === 'geometry') {
        owner.board.sizeId = 19;
      }
      if (changed === 'ended') {
        owner.sessionStatus = 'ended';
      }
      if (changed === 'profile') {
        owner.profile.id = 'other-account';
      }
      await expect(
        bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN),
      ).rejects.toThrow('validation failed');
      expect(received).toEqual([]);
      const predicate = {
        owner: 'session-owner',
        private: 'session-private',
        board: 'board-id',
        geometry: 'board-path',
        ended: 'session-active',
        profile: 'profile-owner',
      }[changed];
      expect(diagnosticLog).toHaveBeenCalledWith(`[screenshot-backend] CPP-WS stage=owner predicate=${predicate}`);
      expect(persist).not.toHaveBeenCalled();
    },
  );

  it('reports safe owner fetch codes while keeping the same rejection and zero upstream joins', async () => {
    const secret = 'Bearer private-token https://private.example/account private-session';
    const error = Object.assign(new Error(secret), {
      code: 'UNSAFE_' + secret,
      cause: { code: 'ETIMEDOUT', message: secret, stack: secret, authToken: secret },
    });
    request.mockRejectedValue(error);
    await expect(
      bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN),
    ).rejects.toThrow('CPP owned-session transport validation failed');
    const text = diagnosticLog.mock.calls.map(([line]) => line).join('\n');
    expect(text).toContain('operation=CppRecordingOwner phase=fetch-error');
    expect(text).toContain('codes=ETIMEDOUT');
    expect(text).not.toContain(secret);
    for (const forbidden of [TOKEN, ACCOUNT, SESSION, PATH, origin, CPP_RECORDING_OWNER_QUERY, 'UNSAFE_']) {
      expect(text).not.toContain(forbidden);
    }
    expect(received).toEqual([]);
    expect(persist).not.toHaveBeenCalled();
  });

  it('reports body failures without logging response text or changing the error', async () => {
    request.mockResolvedValue(new Response('private response with Bearer TOKEN', { status: 502 }));
    await expect(
      bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN),
    ).rejects.toThrow('CPP owned-session transport validation failed');
    const text = diagnosticLog.mock.calls.map(([line]) => line).join('\n');
    expect(text).toContain('operation=CppRecordingOwner phase=body-error');
    expect(text).toContain('status=502');
    expect(text).not.toContain('private response');
    expect(received).toEqual([]);
    expect(persist).not.toHaveBeenCalled();
  });

  it.each([
    ['http-status', { data: null }, 403],
    ['graphql-errors', { errors: [{ message: 'SECRET upstream body' }], data: null }, 200],
    ['owner-data', { data: null }, 200],
    ['response-shape', { data: { mySessions: null, profile: { id: 'SECRET' } } }, 200],
  ] as const)('identifies owner %s without persisting or exposing its payload', async (predicate, body, status) => {
    request.mockResolvedValue(new Response(JSON.stringify(body), { status }));
    await expect(
      bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN),
    ).rejects.toThrow('CPP owned-session transport validation failed');
    expect(diagnosticLog).toHaveBeenCalledWith(`[screenshot-backend] CPP-WS stage=owner predicate=${predicate}`);
    expect(diagnosticLog.mock.calls.map(([line]) => line).join('\n')).not.toContain('SECRET');
    expect(received).toEqual([]);
    expect(persist).not.toHaveBeenCalled();
  });

  it('identifies operation scope before contacting upstream and retains inert passive streams', async () => {
    await expect(
      bridge!.subscribe(
        'private-local-id',
        {
          query: JOIN_SESSION,
          variables: { sessionId: 'private-session-id', boardPath: 'private-board-path' },
        },
        TOKEN,
        () => {},
      ),
    ).rejects.toThrow('CPP owned-session transport validation failed');
    expect(diagnosticLog).toHaveBeenCalledWith('[screenshot-backend] CPP-WS stage=operation predicate=session-id');
    expect(diagnosticLog.mock.calls.map(([line]) => line).join('\n')).not.toContain('private-');
    expect(request).not.toHaveBeenCalled();
    expect(
      await bridge!.subscribe('passive', { query: 'subscription PrivacyChanged { privacyChanged }' }, TOKEN, () => {}),
    ).toBeNull();
    expect(persist).not.toHaveBeenCalled();
  });

  it('keeps diagnostics non-fatal when a logger throws during a genuine owner preview', async () => {
    diagnosticLog.mockImplementation(() => {
      throw new Error('private logger failure');
    });
    await bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN);
    expect(peers.size).toBe(1);
    expect(persist).not.toHaveBeenCalled();
  });

  it('labels an intentional close during a delayed WS upgrade as lifecycle cancellation', async () => {
    const upgradeListeners = http.listeners('upgrade');
    http.removeAllListeners('upgrade');
    let destroyUpgrade = () => {};
    try {
      const upgradeReceived = new Promise<void>((resolve) => {
        http.once('upgrade', (_incoming, socket) => {
          destroyUpgrade = () => socket.destroy();
          resolve();
        });
      });
      const pending = bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN);
      const rejection = expect(pending).rejects.toThrow('CPP owned-session transport validation failed');
      await upgradeReceived;
      bridge!.close();
      await rejection;
      expect(diagnosticLog).toHaveBeenCalledWith('[screenshot-backend] CPP-WS stage=lifecycle predicate=closed');
      expect(diagnosticLog).not.toHaveBeenCalledWith(
        '[screenshot-backend] CPP-WS stage=presence predicate=socket-error',
      );
      expect(persist).not.toHaveBeenCalled();
      expect(received).toEqual([]);
    } finally {
      bridge!.close();
      destroyUpgrade();
      http.removeAllListeners('upgrade');
      for (const listener of upgradeListeners) {
        http.on('upgrade', listener);
      }
    }
  });

  it.each(['error', 'public'] as const)(
    'reports a genuine presence %s failure without relaying or recording secrets',
    async (failure) => {
      presenceFailure = failure;
      await expect(
        bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN),
      ).rejects.toThrow('CPP owned-session transport validation failed');
      expect(diagnosticLog).toHaveBeenCalledWith(
        `[screenshot-backend] CPP-WS stage=presence predicate=${failure === 'error' ? 'upstream-errors' : 'join-private'}`,
      );
      const text = diagnosticLog.mock.calls.map(([line]) => line).join('\n');
      for (const forbidden of ['SECRET', TOKEN, ACCOUNT, SESSION, origin, PATH, owner.profile.displayName]) {
        expect(text).not.toContain(forbidden);
      }
      expect(persist).not.toHaveBeenCalled();
    },
  );

  it('does not contact upstream for other previews, passive streams or queue mutation inputs', async () => {
    await bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: 'other-session' } }, TOKEN);
    expect(
      await bridge!.subscribe('passive', { query: 'subscription PrivacyChanged { privacyChanged }' }, TOKEN, () => {}),
    ).toBeNull();
    for (const variables of [
      { sessionId: 'other-session', boardPath: PATH },
      { sessionId: SESSION, boardPath: PATH, initialQueue: [] },
      { sessionId: SESSION, boardPath: PATH, participantId: ACCOUNT },
      { sessionId: SESSION, boardPath: PATH, sessionName: 'replacement' },
    ]) {
      await expect(bridge!.subscribe('forbidden', { query: JOIN_SESSION, variables }, TOKEN, () => {})).rejects.toThrow(
        'validation failed',
      );
    }
    expect(request).not.toHaveBeenCalled();
    expect(received).toEqual([]);
  });

  it('does not open a connection after capture closes during ownership verification', async () => {
    let release: (() => void) | undefined;
    request.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(JSON.stringify({ data: owner }));
    });
    const pending = bridge!.preparePreview({ query: GET_SESSION, variables: { sessionId: SESSION } }, TOKEN);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    bridge!.close();
    release!();
    await expect(pending).rejects.toThrow('validation failed');
    expect(peers.size).toBe(0);
    expect(received).toEqual([]);
  });

  it.each(['id', 'boardPath', 'isPublic'] as const)(
    'rejects an upstream native join with changed %s before persistence or relay',
    async (field) => {
      joinOverride = field === 'isPublic' ? { isPublic: true } : { [field]: 'another-scope' };
      const frames: Array<{ type: string }> = [];
      await bridge!.subscribe(
        'native-join',
        { query: JOIN_SESSION, variables: { sessionId: SESSION, boardPath: PATH } },
        TOKEN,
        (frame) => frames.push(frame),
      );
      await vi.waitFor(() => expect(frames).toHaveLength(1));
      expect(frames[0].type).toBe('error');
      expect(persist).not.toHaveBeenCalled();
    },
  );

  it('suppresses a cancelled native operation while allowing a replacement with the same local ID', async () => {
    let release: (() => void) | undefined;
    request.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(JSON.stringify({ data: owner }));
    });
    let current = true;
    const operation = { query: JOIN_SESSION, variables: { sessionId: SESSION, boardPath: PATH } };
    const staleFrames: unknown[] = [];
    const stale = bridge!.subscribe(
      'reused',
      operation,
      TOKEN,
      (frame) => staleFrames.push(frame),
      () => current,
    );
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    current = false;
    release!();
    expect(await stale).toBeNull();
    const frames: unknown[] = [];
    await bridge!.subscribe('reused', operation, TOKEN, (frame) => frames.push(frame));
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    expect(staleFrames).toEqual([]);
    expect(received.filter((frame) => frame.payload?.query === JOIN_SESSION)).toHaveLength(2);
  });

  it('relays later live events while persisting only the genuine initial snapshot', async () => {
    const frames: unknown[] = [];
    await bridge!.subscribe(
      'queue',
      { query: QUEUE_UPDATES_SUBSCRIPTION, variables: { sessionId: SESSION } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    const subscribed = received.find((frame) => frame.payload?.query === QUEUE_UPDATES_SUBSCRIPTION) as { id?: string };
    const upstream = [...peers][0];
    upstream.send(
      JSON.stringify({
        id: subscribed.id,
        type: 'next',
        payload: { data: { queueUpdates: { __typename: 'QueueItemAdded', sequence: 2 } } },
      }),
    );
    upstream.send(
      JSON.stringify({
        id: subscribed.id,
        type: 'next',
        payload: { data: { queueUpdates: { __typename: 'FullSync', sequence: 3 } } },
      }),
    );
    await vi.waitFor(() => expect(frames).toHaveLength(3));
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('relays minimal iOS responses first but records only the later actual full RN source', async () => {
    const frames: unknown[] = [];
    await bridge!.subscribe(
      'ios-join',
      { query: NATIVE_CAMPAIGN_JOIN_QUERY, variables: { sessionId: SESSION, boardPath: '/kilter/1/10/1,20/0' } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await bridge!.subscribe(
      'ios-queue',
      { query: NATIVE_IOS_QUEUE_UPDATES, variables: { sessionId: SESSION } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await vi.waitFor(() => expect(frames).toHaveLength(3));
    expect(persist).not.toHaveBeenCalled();
    await bridge!.subscribe(
      'rn-join',
      { query: JOIN_SESSION, variables: { sessionId: SESSION, boardPath: PATH } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await bridge!.subscribe(
      'rn-queue',
      { query: QUEUE_UPDATES_SUBSCRIPTION, variables: { sessionId: SESSION } },
      TOKEN,
      (frame) => frames.push(frame),
    );
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    expect(persist.mock.calls.map(([operation]) => operation.query)).toEqual([
      JOIN_SESSION,
      QUEUE_UPDATES_SUBSCRIPTION,
    ]);
    const minimalFixture: GraphqlFixtureFile = {
      formatVersion: 1,
      operationName: 'QueueUpdates',
      query: NATIVE_IOS_QUEUE_UPDATES,
      documentHash: 'native-document',
      variablesHash: 'session-variables',
      variables: { sessionId: SESSION },
      response: { data: { queueUpdates: queueSnapshot } },
      status: 200,
      recordedAt: '2026-10-12T00:00:00Z',
      upstream: origin,
    };
    expect(
      replayCampaignSessionResponse(QUEUE_UPDATES_SUBSCRIPTION, { sessionId: SESSION }, minimalFixture),
    ).toBeNull();
    for (const variables of [
      { sessionId: 'other-session', boardPath: '/kilter/1/10/1,20/0' },
      { sessionId: SESSION, boardPath: '/kilter/1/19/1,20/0' },
      { sessionId: SESSION, boardPath: '/kilter/1/10/1,20/40' },
      { sessionId: SESSION, boardPath: '/kilter/1/10/1,20/0', username: owner.profile.displayName },
    ]) {
      await expect(
        bridge!.subscribe('wrong-native', { query: NATIVE_CAMPAIGN_JOIN_QUERY, variables }, TOKEN, () => {}),
      ).rejects.toThrow('validation failed');
    }
    Object.assign(owner.board, { slug: 'actual-private-board' });
    await expect(
      bridge!.subscribe(
        'wrong-native-named',
        {
          query: NATIVE_CAMPAIGN_JOIN_QUERY,
          variables: { sessionId: SESSION, boardPath: '/b/actual-private-board/40' },
        },
        TOKEN,
        () => {},
      ),
    ).rejects.toThrow('validation failed');
  });

  it('records through backend guards and permits completed/cancelled native ID reuse', async () => {
    recordingDir = mkdtempSync(join(tmpdir(), 'cpp-genuine-ws-'));
    vi.stubEnv(
      'BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO',
      JSON.stringify({
        sharedSessionId: SESSION,
        boards: ['primary', 'second', 'third', 'fourth', 'fifth', 'sixth'],
        cpp: {
          target: 'kilter',
          boardReadyText: {},
          scenes: {
            search: { boardId: scope.boardUuid, readyText: 'Actual climb' },
            queue: { boardId: scope.boardUuid, readyText: 'Actual climb', sessionId: SESSION },
          },
        },
      }),
    );
    recorder = createScreenshotBackend({
      mode: 'record',
      flow: 'app-store-cpp',
      fixturesDir: recordingDir,
      upstreamUrl: origin,
      fresh: true,
      frozenNow: '2026-10-12T00:00:00Z',
      log: diagnosticLog,
    });
    const port = await recorder.listen(0, '127.0.0.1');
    const jwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: ACCOUNT })).toString('base64url')}.live-signature`;
    await fetch(`http://127.0.0.1:${port}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ query: GET_PROFILE }),
    });
    expect(readScreenshotFixtureManifest(recordingDir)?.accountUserId).toBe(ACCOUNT);
    const preview = await fetch(`http://127.0.0.1:${port}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ query: GET_SESSION, variables: { sessionId: SESSION } }),
    });
    expect(await preview.json()).toMatchObject({ data: { session: { id: SESSION, users: [{ id: ACCOUNT }] } } });
    const native = new WebSocket(`ws://127.0.0.1:${port}/graphql`, 'graphql-transport-ws');
    await once(native, 'open');
    const frames: Array<{ id?: string; type: string }> = [];
    native.on('message', (raw) => {
      const resolveBytes = () => {
        if (Array.isArray(raw)) {
          return Buffer.concat(raw);
        }
        if (Buffer.isBuffer(raw)) {
          return raw;
        }
        return Buffer.from(raw);
      };
      const bytes = resolveBytes();
      frames.push(JSON.parse(bytes.toString('utf8')));
    });
    native.send(JSON.stringify({ type: 'connection_init', payload: { authToken: jwt } }));
    await vi.waitFor(() => expect(frames.some((frame) => frame.type === 'connection_ack')).toBe(true));
    const joinOperation = {
      query: JOIN_SESSION,
      variables: { sessionId: SESSION, boardPath: PATH, username: owner.profile.displayName, avatarUrl: null },
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const completed = frames.filter((frame) => frame.id === 'join' && frame.type === 'complete').length;
      native.send(JSON.stringify({ id: 'join', type: 'subscribe', payload: joinOperation }));
      await vi.waitFor(() =>
        expect(frames.filter((frame) => frame.id === 'join' && frame.type === 'complete')).toHaveLength(completed + 1),
      );
    }
    const queueOperation = { query: QUEUE_UPDATES_SUBSCRIPTION, variables: { sessionId: SESSION } };
    native.send(JSON.stringify({ id: 'queue', type: 'subscribe', payload: queueOperation }));
    native.send(JSON.stringify({ id: 'queue', type: 'complete' }));
    native.send(JSON.stringify({ id: 'queue', type: 'subscribe', payload: queueOperation }));
    await vi.waitFor(() => expect(frames.some((frame) => frame.id === 'queue' && frame.type === 'next')).toBe(true));
    expect(native.readyState).toBe(WebSocket.OPEN);
    const manifest = readScreenshotFixtureManifest(recordingDir)!;
    expect(manifest.graphql.filter((entry) => entry.operationName === 'JoinSession')).toHaveLength(1);
    expect(manifest.graphql.filter((entry) => entry.operationName === 'QueueUpdates')).toHaveLength(1);
    expect(diagnosticLog).toHaveBeenCalledWith(
      '[screenshot-backend] CPP-WS stage=presence predicate=snapshot-accepted',
    );
    expect(diagnosticLog).toHaveBeenCalledWith('[screenshot-backend] CPP-WS stage=operation predicate=first-snapshot');
    for (const file of listFixtureFiles(recordingDir)) {
      expect(readFileSync(join(recordingDir, file), 'utf8')).not.toContain(jwt);
    }
    native.close();
    await once(native, 'close');
    expect(peers.size).toBe(1);
    await recorder.close();
    recorder = undefined;
    await vi.waitFor(() => expect(peers.size).toBe(0));
    async function replayResponse(query: string, variables: Record<string, unknown>) {
      const boundPort = await recorder!.listen(0, '127.0.0.1');
      const response = await fetch(`http://127.0.0.1:${boundPort}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      const body: unknown = await response.json();
      await recorder!.close();
      recorder = undefined;
      return body;
    }
    const replayOptions = {
      mode: 'replay' as const,
      fixturesDir: recordingDir,
      upstreamUrl: null,
      frozenNow: manifest.frozenNow,
      log: () => {},
    };
    recorder = createScreenshotBackend(replayOptions);
    expect(
      await replayResponse(NATIVE_CAMPAIGN_JOIN_QUERY, { sessionId: SESSION, boardPath: '/kilter/1/10/1,20/0' }),
    ).toEqual({ data: { joinSession: { id: SESSION, clientId: 'actual-client' } } });
    recorder = createScreenshotBackend(replayOptions);
    expect(await replayResponse(NATIVE_IOS_QUEUE_UPDATES, { sessionId: SESSION })).toMatchObject({
      data: {
        queueUpdates: {
          __typename: 'FullSync',
          state: { queue: [{ uuid: 'genuine-queue-item', climb: { name: 'Actual climb' } }] },
        },
      },
    });
    recorder = createScreenshotBackend(replayOptions);
    expect(await replayResponse(NATIVE_IOS_QUEUE_UPDATES, { sessionId: 'other-session' })).toHaveProperty('errors');
    const cpp = manifest.capture!.cpp!;
    for (const invalidCpp of [
      {
        ...cpp,
        scenes: {
          ...cpp.scenes,
          search: { ...cpp.scenes.search, boardId: undefined },
          queue: { ...cpp.scenes.queue, boardId: undefined },
        },
      },
      { ...cpp, scenes: { ...cpp.scenes, queue: { ...cpp.scenes.queue, boardId: 'mismatched-board' } } },
      { ...cpp, target: 'unknown-target' },
    ]) {
      writeFileSync(
        join(recordingDir, 'manifest.json'),
        JSON.stringify({ ...manifest, capture: { ...manifest.capture, cpp: invalidCpp } }),
      );
      recorder = createScreenshotBackend(replayOptions);
      expect(await replayResponse(NATIVE_IOS_QUEUE_UPDATES, { sessionId: SESSION })).toHaveProperty('errors');
    }
    writeFileSync(join(recordingDir, 'manifest.json'), JSON.stringify(manifest));
    const entry = manifest.graphql.find((item) => item.operationName === 'QueueUpdates')!;
    const filename = join(recordingDir, entry.file);
    const recorded = JSON.parse(readFileSync(filename, 'utf8')) as {
      response: { data: { queueUpdates: { state: { stateHash?: string } } } };
    };
    delete recorded.response.data.queueUpdates.state.stateHash;
    writeFileSync(filename, JSON.stringify(recorded));
    recorder = createScreenshotBackend(replayOptions);
    expect(await replayResponse(NATIVE_IOS_QUEUE_UPDATES, { sessionId: SESSION })).toHaveProperty('errors');
    const defaultManifest = { ...manifest, flow: 'app-store' };
    writeFileSync(join(recordingDir, 'manifest.json'), JSON.stringify(defaultManifest));
    recorder = createScreenshotBackend(replayOptions);
    expect(
      await replayResponse(NATIVE_CAMPAIGN_JOIN_QUERY, { sessionId: SESSION, boardPath: '/kilter/1/10/1,20/0' }),
    ).toHaveProperty('errors');
  });
});
