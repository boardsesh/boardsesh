/// <reference types="node" />

// End-to-end over a real socket: record against an in-test upstream, then
// replay the fixture set that produced. Everything here is a capture failure
// that is invisible in the PNGs — a miss answered as a 5xx would replace the
// screen under capture with an offline banner, a token written into a fixture
// would be a credential in git, and a fixture keyed on the wrong bytes would
// shoot the wrong data with no error at all.

import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import sharp from 'sharp';
import { prepareIosCampaignFixtures } from '../prepare-ios-campaign-fixtures';
import { NATIVE_CAMPAIGN_JOIN_QUERY, NATIVE_CAMPAIGN_REGISTER_QUERY } from '../lib/screenshot-campaign-session';
import { SEARCH_CLIMBS_COUNT } from '../../packages/shared/graphql/src/operations/climb-search';

import {
  createScreenshotBackend,
  isFixtureFileWithinDirectory,
  listFixtureFiles,
  readScreenshotFixtureManifest,
  type ScreenshotBackendServer,
} from '../lib/screenshot-backend';
import {
  FIXTURE_SIZE_NOTE_BYTES,
  RE_RECORD_COMMAND,
  REPLAY_DEFAULT_RESPONSES,
  findScreenshotBackendNotes,
  findScreenshotBackendProblems,
  fixtureSizeNote,
  validateScreenshotFixtureManifest,
} from '../lib/screenshot-fixtures';

const FROZEN_NOW = '2026-09-08T09:00:00Z';
const ACCOUNT_EMAIL = 'shots@boardsesh.com';
const ACCOUNT_USER_ID = '11111111-2222-3333-4444-555555555555';
const AVATAR_BYTES = Buffer.from('fake-jpeg-bytes-for-the-avatar', 'utf8');

const base64Url = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');

// A real jwt SHAPE, because the recorder reads the account's user id out of it
// and the app reads its own id out of the synthetic one replay hands back. The
// whole token and its payload segment are both things that must never reach
// disk — only the `sub` inside may.
const UPSTREAM_JWT_PAYLOAD = base64Url(JSON.stringify({ sub: ACCOUNT_USER_ID, email: ACCOUNT_EMAIL }));
const UPSTREAM_JWT = `${base64Url('{"alg":"HS256","typ":"JWT"}')}.${UPSTREAM_JWT_PAYLOAD}.upstream-signature-never-on-disk`;
const UPSTREAM_REFRESH_TOKEN = 'upstream-refresh-token-that-must-never-reach-disk';

/**
 * A local copy of `userIdFromJwt`'s parsing rules
 * (packages/mobile/src/lib/jwt-user-id.ts): exactly three dot-separated
 * segments, `sub` read out of the base64url middle one. Copied rather than
 * imported so this test fails if the replay token stops being decodable by the
 * app, not merely if it stops matching the backend's own encoder.
 */
function subjectFromJwt(token: string): string | undefined {
  const segments = token.split('.');
  if (segments.length !== 3) {
    return undefined;
  }
  const payload: unknown = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
  if (typeof payload !== 'object' || payload === null) {
    return undefined;
  }
  const subject = (payload as { sub?: unknown }).sub;
  return typeof subject === 'string' ? subject : undefined;
}

const SYNC_TICKS_QUERY =
  'query SyncTicks($cursor: SyncCursorInput) {\n  syncTicks(cursor: $cursor) {\n    documents\n  }\n}';
const SYNC_TICKS_RESPONSE = { data: { syncTicks: { documents: [{ uuid: 'tick-1' }] } } };

type UpstreamHarness = {
  server: Server;
  origin: string;
  /** Set to make the next /graphql POST answer with this instead of the canned body. */
  nextGraphqlResponse: { status: number; body: unknown } | null;
  nextGraphqlBarrier: Promise<void> | null;
  graphqlRequests: Array<{ operationName?: string; authorization?: string }>;
  staticRequestPaths: string[];
};

async function startUpstream(): Promise<UpstreamHarness> {
  const harness: Partial<UpstreamHarness> & Pick<UpstreamHarness, 'graphqlRequests' | 'staticRequestPaths'> = {
    nextGraphqlResponse: null,
    nextGraphqlBarrier: null,
    graphqlRequests: [],
    staticRequestPaths: [],
  };

  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? '/', 'http://upstream.local');
    if (request.method === 'POST' && requestUrl.pathname === '/graphql') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { operationName?: string };
        harness.graphqlRequests.push({
          operationName: body.operationName,
          authorization: request.headers.authorization,
        });
        const canned = harness.nextGraphqlResponse;
        harness.nextGraphqlResponse = null;
        const barrier = harness.nextGraphqlBarrier;
        harness.nextGraphqlBarrier = null;
        const status = canned?.status ?? 200;
        const payload = JSON.stringify(canned?.body ?? SYNC_TICKS_RESPONSE);
        void (barrier ?? Promise.resolve()).then(() => {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(payload);
        });
      });
      return;
    }
    if (request.method === 'POST' && requestUrl.pathname.startsWith('/auth/native/')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          jwt: UPSTREAM_JWT,
          refreshToken: UPSTREAM_REFRESH_TOKEN,
          expiresAt: '2026-09-09T09:00:00.000Z',
        }),
      );
      return;
    }
    // PROD answers /static/* with a 302 to a CDN; the recorder must follow it
    // and still key by the ORIGINAL path.
    if (request.method === 'GET' && requestUrl.pathname === '/static/avatars/marco.jpg') {
      harness.staticRequestPaths.push(requestUrl.pathname + requestUrl.search);
      response.writeHead(302, { location: '/cdn/redirected-avatar.jpg' });
      response.end();
      return;
    }
    if (request.method === 'GET' && requestUrl.pathname === '/cdn/redirected-avatar.jpg') {
      harness.staticRequestPaths.push(requestUrl.pathname);
      response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': AVATAR_BYTES.length });
      response.end(AVATAR_BYTES);
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{"error":"not found"}');
  });

  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

  return Object.assign(harness as UpstreamHarness, { server, origin: `http://127.0.0.1:${port}` });
}

function stopUpstream(harness: UpstreamHarness): Promise<void> {
  return new Promise<void>((resolve) => {
    harness.server.closeAllConnections();
    harness.server.close(() => resolve());
  });
}

describe('screenshot backend', () => {
  let fixturesDir: string;
  let upstream: UpstreamHarness;
  let backend: ScreenshotBackendServer | null = null;
  let backendOrigin = '';
  let logLines: string[] = [];

  const start = async (options: {
    mode: 'replay' | 'record';
    fresh?: boolean;
    pseudonymise?: boolean;
    flow?: string;
  }): Promise<void> => {
    logLines = [];
    backend = createScreenshotBackend({
      mode: options.mode,
      fixturesDir,
      upstreamUrl: options.mode === 'record' ? upstream.origin : null,
      frozenNow: FROZEN_NOW,
      log: (line) => logLines.push(line),
      fresh: options.fresh,
      ...(options.pseudonymise === undefined ? {} : { pseudonymise: options.pseudonymise }),
      flow: options.flow ?? 'app-store',
    });
    const port = await backend.listen(0);
    backendOrigin = `http://127.0.0.1:${port}`;
  };

  const stop = async (): Promise<void> => {
    if (!backend) {
      return;
    }
    await backend.close();
    backend = null;
  };

  const postGraphql = (body: unknown): Promise<Response> =>
    fetch(`${backendOrigin}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${UPSTREAM_JWT}` },
      body: JSON.stringify(body),
    });

  const hasLine = (fragment: string): boolean => logLines.some((line) => line.includes(fragment));

  const openGraphqlSocket = async (initialize = true) => {
    const socket = new WebSocket(`${backendOrigin.replace('http://', 'ws://')}/graphql`, 'graphql-transport-ws');
    const received: Array<Record<string, unknown>> = [];
    socket.on('message', (frame) => {
      const resolveBytes = () => {
        if (Array.isArray(frame)) {
          return Buffer.concat(frame);
        }
        if (Buffer.isBuffer(frame)) {
          return frame;
        }
        return Buffer.from(frame);
      };
      const bytes = resolveBytes();
      received.push(JSON.parse(bytes.toString('utf8')) as Record<string, unknown>);
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    if (initialize) {
      socket.send(JSON.stringify({ type: 'connection_init' }));
      await expect.poll(() => received.length).toBe(1);
      expect(received[0]).toEqual({ type: 'connection_ack' });
    }
    return {
      socket,
      received,
      // A pong is a barrier: all synchronous responses to earlier frames have
      // arrived, including any unwanted complete after a subscription snapshot.
      exchange: async (message: unknown): Promise<Array<Record<string, unknown>>> => {
        const startIndex = received.length;
        socket.send(JSON.stringify(message));
        socket.send(JSON.stringify({ type: 'ping' }));
        await expect.poll(() => received.length > startIndex && received.at(-1)?.type === 'pong').toBe(true);
        return received.slice(startIndex, -1);
      },
      close: () =>
        new Promise<void>((resolve) => {
          socket.once('close', () => resolve());
          socket.close();
        }),
    };
  };

  beforeEach(async () => {
    fixturesDir = mkdtempSync(join(tmpdir(), 'screenshot-fixtures-'));
    upstream = await startUpstream();
  });

  afterEach(async () => {
    await stop();
    await stopUpstream(upstream);
    rmSync(fixturesDir, { recursive: true, force: true });
  });

  it('replays a pre-Aurora snapshot for exact optional opt-in without changing fixture keys', async () => {
    const legacy =
      'query BoardRecentHistory($boardId: Int!) { boardRecentHistory(boardId: $boardId) { climbUuid source } }';
    const current =
      'query BoardRecentHistory($boardId: Int!, $boardUuid: ID, $includeAurora: Boolean) { boardRecentHistory(boardId: $boardId, boardUuid: $boardUuid, includeAurora: $includeAurora) { climbUuid source } }';
    const response = { data: { boardRecentHistory: [{ climbUuid: 'recorded', source: 'kilter' }] } };
    await start({ mode: 'record', fresh: true });
    upstream.nextGraphqlResponse = { status: 200, body: response };
    await postGraphql({ operationName: 'BoardRecentHistory', query: legacy, variables: { boardId: 42 } });
    await stop();
    const manifestBytes = readFileSync(join(fixturesDir, 'manifest.json'));
    const requests = upstream.graphqlRequests.length;
    await start({ mode: 'replay' });
    expect(
      await (
        await postGraphql({
          operationName: 'BoardRecentHistory',
          query: current,
          variables: { boardId: 42, includeAurora: true },
        })
      ).json(),
    ).toEqual(response);
    const wrongBoard = await (
      await postGraphql({
        operationName: 'BoardRecentHistory',
        query: current,
        variables: { boardId: 42, includeAurora: true, boardUuid: 'other-wall' },
      })
    ).json();
    expect(wrongBoard.errors).toBeDefined();
    const changedSelection = await (
      await postGraphql({
        operationName: 'BoardRecentHistory',
        query: current.replace('climbUuid source', 'climbUuid source angle'),
        variables: { boardId: 42, includeAurora: true },
      })
    ).json();
    expect(changedSelection.errors).toBeDefined();
    expect(upstream.graphqlRequests).toHaveLength(requests);
    expect(readFileSync(join(fixturesDir, 'manifest.json'))).toEqual(manifestBytes);
  });

  it('does not reuse a capability-aware default-false snapshot for an unrecorded true request', async () => {
    const query =
      'query BoardRecentHistory($boardId: Int!, $boardUuid: ID, $includeAurora: Boolean) { boardRecentHistory(boardId: $boardId, boardUuid: $boardUuid, includeAurora: $includeAurora) { climbUuid source } }';
    const legacyResponse = { data: { boardRecentHistory: [{ climbUuid: 'native', source: 'boardsesh' }] } };
    const capableResponse = { data: { boardRecentHistory: [{ climbUuid: 'import', source: 'aurora' }] } };
    await start({ mode: 'record', fresh: true });
    upstream.nextGraphqlResponse = { status: 200, body: legacyResponse };
    await postGraphql({ operationName: 'BoardRecentHistory', query, variables: { boardId: 42 } });
    upstream.nextGraphqlResponse = { status: 200, body: capableResponse };
    await postGraphql({ operationName: 'BoardRecentHistory', query, variables: { boardId: 43, includeAurora: true } });
    await stop();
    await start({ mode: 'replay' });
    const unrecorded = await (
      await postGraphql({ operationName: 'BoardRecentHistory', query, variables: { boardId: 42, includeAurora: true } })
    ).json();
    expect(unrecorded.errors).toBeDefined();
    expect(
      await (await postGraphql({ operationName: 'BoardRecentHistory', query, variables: { boardId: 42 } })).json(),
    ).toEqual(legacyResponse);
    expect(
      await (
        await postGraphql({
          operationName: 'BoardRecentHistory',
          query,
          variables: { boardId: 43, includeAurora: true },
        })
      ).json(),
    ).toEqual(capableResponse);
  });

  it('persists the record capture scenario and keeps it when replay has a different environment', async () => {
    const capture = {
      sharedSessionId: '00000000-0000-4000-8000-000000000004',
      boards: ['Liz', 'Cherry', 'Bowlo', 'Kilter', 'Tension', 'MoonBoard'],
      cpp: {
        target: 'spray',
        boardReadyText: { 'spray-liz': 'Actual Liz climb' },
        scenes: { queue: { boardId: ACCOUNT_USER_ID, readyText: 'Actual queued climb' } },
      },
    };
    try {
      vi.stubEnv('BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO', JSON.stringify(capture));
      await start({ mode: 'record', fresh: true });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } });
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)?.capture).toEqual(capture);
      const persisted = readFileSync(join(fixturesDir, 'manifest.json'));
      vi.stubEnv('BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO', '{invalid replay environment');
      await start({ mode: 'replay' });
      expect(
        await (
          await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } })
        ).json(),
      ).toEqual(SYNC_TICKS_RESPONSE);
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)?.capture).toEqual(capture);
      expect(readFileSync(join(fixturesDir, 'manifest.json'))).toEqual(persisted);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects an invalid record scenario before fresh mode removes a previous recording', async () => {
    try {
      vi.stubEnv('BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO', '');
      await start({ mode: 'record', fresh: true });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } });
      await stop();
      const originals = new Map(
        listFixtureFiles(fixturesDir).map((file) => [file, readFileSync(join(fixturesDir, file))]),
      );
      expect(originals.size).toBeGreaterThan(1);
      vi.stubEnv(
        'BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO',
        JSON.stringify({ sharedSessionId: 'invalid', boards: ['Liz', 'Bowlo'] }),
      );
      await expect(start({ mode: 'record', fresh: true })).rejects.toThrow('capture.sharedSessionId must be a UUID');
      expect(listFixtureFiles(fixturesDir).sort()).toEqual([...originals.keys()].sort());
      for (const [file, bytes] of originals) {
        expect(readFileSync(join(fixturesDir, file))).toEqual(bytes);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('projects recorded native identity, refuses APNs locally, and reports corrupted session fixtures as misses', async () => {
    await start({ mode: 'record', flow: 'app-store-campaign' });
    upstream.nextGraphqlResponse = {
      status: 200,
      body: { data: { joinSession: { id: 'crew', clientId: 'recorded-client', boardPath: 'kilter/8/25/26,27/35' } } },
    };
    await postGraphql({
      query:
        'mutation JoinSession($sessionId: ID!, $boardPath: String!) { joinSession(sessionId: $sessionId, boardPath: $boardPath) { id clientId boardPath } }',
      variables: { sessionId: 'crew', boardPath: 'kilter/8/25/26,27/35' },
    });
    await stop();
    await start({ mode: 'replay', flow: 'app-store-campaign' });
    const nativeRequest = {
      query: NATIVE_CAMPAIGN_JOIN_QUERY,
      variables: { sessionId: 'crew', boardPath: '/kilter/8/25/26,27/0' },
    };
    expect(await (await postGraphql(nativeRequest)).json()).toEqual({
      data: { joinSession: { id: 'crew', clientId: 'recorded-client' } },
    });
    const upstreamCount = upstream.graphqlRequests.length;
    const denied = await (
      await postGraphql({
        query: NATIVE_CAMPAIGN_REGISTER_QUERY,
        variables: { sessionId: 'crew', token: 'private-device-token' },
      })
    ).json();
    expect(denied).toEqual({ errors: [{ message: 'APNs registration is disabled in local screenshot replay' }] });
    expect(upstream.graphqlRequests).toHaveLength(upstreamCount);
    expect(logLines.join('\n')).not.toContain('private-device-token');
    const manifest = readScreenshotFixtureManifest(fixturesDir)!;
    writeFileSync(join(fixturesDir, manifest.graphql[0].file), 'corrupt');
    await postGraphql(nativeRequest);
    expect(hasLine('unreadable-fixture')).toBe(true);
  });

  it('prepares a portable photo and replays exact bytes over HTTP and WebSocket on a new port', async () => {
    const wallUuid = '00000000-0000-4000-8000-000000000047';
    const photoObjectPath = `/spray-walls/${wallUuid}/00000000-0000-4000-8000-000000000048.jpg`;
    const photoBytes = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#123456' } })
      .png()
      .toBuffer();
    const photo = {
      url: `https://bucket.r2.cloudflarestorage.com${photoObjectPath}?X-Amz-Signature=private`,
      expiresAt: '2026-09-08T10:00:00Z',
      width: 3,
      height: 2,
    };
    const request = {
      operationName: 'GetSprayWallRenderData',
      query: 'query GetSprayWallRenderData($uuid: ID!) { sprayWallRenderData(uuid: $uuid) { photo { url } } }',
      variables: { uuid: wallUuid },
    };
    await start({ mode: 'record', fresh: true });
    const recordedOrigin = backendOrigin;
    upstream.nextGraphqlResponse = {
      status: 200,
      body: { data: { sprayWallRenderData: { photo, wall: { uuid: wallUuid, currentVersion: { photo } } } } },
    };
    await postGraphql(request);
    await stop();
    const recordingDir = fixturesDir;
    const candidateDir = join(recordingDir, 'candidate');
    const download: typeof fetch = async () => new Response(new Uint8Array(photoBytes));
    await expect(prepareIosCampaignFixtures(recordingDir, candidateDir, 'wrong-wall', 47, download)).rejects.toThrow(
      'Uncaptured signed photo URL',
    );
    await prepareIosCampaignFixtures(recordingDir, candidateDir, wallUuid, 47, download);
    fixturesDir = candidateDir;
    try {
      await start({ mode: 'replay' });
      expect(backendOrigin).not.toBe(recordedOrigin);
      const response = (await (await postGraphql(request)).json()) as {
        data: { sprayWallRenderData: { photo: { url: string } } };
      };
      const photoUrl = response.data.sprayWallRenderData.photo.url;
      expect(new URL(photoUrl).port).toBe(new URL(backendOrigin).port);
      expect(new URL(photoUrl).pathname.endsWith(photoObjectPath)).toBe(true);
      expect(photoUrl).not.toContain('Signature');
      const bytes = await fetch(photoUrl);
      expect(bytes.headers.get('content-type')).toContain('image/png');
      expect(Buffer.from(await bytes.arrayBuffer())).toEqual(photoBytes);
      const socket = await openGraphqlSocket();
      try {
        const frames = await socket.exchange({ type: 'subscribe', id: 'photo', payload: request });
        expect(frames[0]).toMatchObject({ type: 'next', payload: response });
      } finally {
        await socket.close();
      }
      await stop();
      const manifest = readScreenshotFixtureManifest(candidateDir)!;
      writeFileSync(join(candidateDir, 'manifest.json'), JSON.stringify({ ...manifest, static: [] }));
      await expect(start({ mode: 'replay' })).rejects.toThrow(
        'invalid or unbundled reserved screenshot asset reference',
      );
    } finally {
      await stop();
      fixturesDir = recordingDir;
    }
  });

  describe('count pagination replay compatibility', () => {
    const input = {
      boardName: 'spray',
      layoutId: 720,
      sizeId: 720,
      setIds: '1',
      angle: 35,
      boardUuid: 'owned-spray-board',
      userId: ACCOUNT_USER_ID,
      minGrade: 10,
      maxGrade: 20,
      onlyOwned: true,
    };
    const request = (variables: unknown, query = SEARCH_CLIMBS_COUNT) => ({
      operationName: 'SearchClimbsCount',
      query,
      variables,
    });
    const recordCount = async (variables: unknown, count: unknown, errors?: unknown) => {
      const response = { data: { searchClimbs: { totalCount: count } }, ...(errors === undefined ? {} : { errors }) };
      upstream.nextGraphqlResponse = { status: 200, body: response };
      await postGraphql(request(variables));
      return response;
    };

    it.each([0, 7])('replays genuine count %i across pagination changes without rewriting fixtures', async (count) => {
      await start({ mode: 'record', fresh: true });
      const response = await recordCount({ input: { ...input, page: 0, pageSize: 1 } }, count);
      await stop();
      const originals = new Map(
        listFixtureFiles(fixturesDir).map((file) => [file, readFileSync(join(fixturesDir, file))]),
      );
      const upstreamRequests = upstream.graphqlRequests.length;
      await start({ mode: 'replay' });
      for (const countInput of [input, { ...input, page: 2, pageSize: 50 }, { ...input, pageSize: 25 }]) {
        expect(await (await postGraphql(request({ input: countInput }))).json()).toEqual(response);
      }
      expect(upstream.graphqlRequests).toHaveLength(upstreamRequests);
      expect(backend?.stats().misses).toBe(0);
      expect(backend?.stats().hits).toBe(3);
      expect(listFixtureFiles(fixturesDir).sort()).toEqual([...originals.keys()].sort());
      for (const [file, bytes] of originals) {
        expect(readFileSync(join(fixturesDir, file))).toEqual(bytes);
      }
    });

    it('keeps exact recordings first and rejects contradictory paginated counts', async () => {
      await start({ mode: 'record', fresh: true });
      const firstVariables = { input: { ...input, page: 0, pageSize: 1 } };
      const secondVariables = { input: { ...input, page: 1, pageSize: 1 } };
      const firstResponse = await recordCount(firstVariables, 7);
      const secondResponse = await recordCount(secondVariables, 8);
      await stop();
      await start({ mode: 'replay' });
      expect(await (await postGraphql(request(firstVariables))).json()).toEqual(firstResponse);
      expect(await (await postGraphql(request(secondVariables))).json()).toEqual(secondResponse);
      expect(await (await postGraphql(request({ input }))).json()).toHaveProperty('errors');
      expect(hasLine('MISS graphql SearchClimbsCount')).toBe(true);
    });

    it('accepts matching genuine counts and rejects all filter, board, angle and privacy drift', async () => {
      await start({ mode: 'record', fresh: true });
      const response = await recordCount({ input: { ...input, page: 0, pageSize: 1 } }, 7);
      await recordCount({ input: { ...input, page: 1, pageSize: 50 } }, 7);
      await stop();
      await start({ mode: 'replay' });
      expect(await (await postGraphql(request({ input }))).json()).toEqual(response);
      for (const change of [
        { minGrade: 11 },
        { maxGrade: 21 },
        { boardName: 'kilter' },
        { layoutId: 721 },
        { sizeId: 721 },
        { setIds: '2' },
        { boardUuid: 'other-board' },
        { angle: 40 },
        { userId: 'other-climber' },
        { onlyOwned: false },
        { searchQuery: 'different blocks' },
      ]) {
        expect(await (await postGraphql(request({ input: { ...input, ...change } }))).json()).toHaveProperty('errors');
      }
      expect(await (await postGraphql(request({ input, privacy: 'different' }))).json()).toHaveProperty('errors');
      expect(
        await (
          await postGraphql(request({ input }, SEARCH_CLIMBS_COUNT.replace('totalCount', 'totalCount hasMore')))
        ).json(),
      ).toHaveProperty('errors');
      expect(await (await postGraphql({ ...request({ input }), operationName: 'SearchClimbs' })).json()).toHaveProperty(
        'errors',
      );
    });

    it.each([-1, 1.5, '7', null])('rejects an invalid recorded count %j', async (count) => {
      await start({ mode: 'record', fresh: true });
      await recordCount({ input: { ...input, page: 0, pageSize: 1 } }, count);
      await stop();
      await start({ mode: 'replay' });
      expect(await (await postGraphql(request({ input }))).json()).toHaveProperty('errors');
    });

    it('rejects an error-bearing candidate even when another count agrees', async () => {
      await start({ mode: 'record', fresh: true });
      await recordCount({ input: { ...input, page: 0, pageSize: 1 } }, 7);
      await recordCount({ input: { ...input, page: 1, pageSize: 1 } }, 7, [{ message: 'Private wall unavailable' }]);
      await stop();
      await start({ mode: 'replay' });
      expect(await (await postGraphql(request({ input }))).json()).toHaveProperty('errors');
    });

    it('rejects count fixture bytes whose input no longer matches the recorded key', async () => {
      await start({ mode: 'record', fresh: true });
      await recordCount({ input: { ...input, page: 0, pageSize: 1 } }, 7);
      await stop();
      const entry = readScreenshotFixtureManifest(fixturesDir)!.graphql[0];
      const path = join(fixturesDir, entry.file);
      const fixture = JSON.parse(readFileSync(path, 'utf8'));
      fixture.variables.input.pageSize = 99;
      writeFileSync(path, JSON.stringify(fixture));
      await start({ mode: 'replay' });
      expect(await (await postGraphql(request({ input }))).json()).toHaveProperty('errors');
    });
  });

  it('replays the known nullable spray field without changing old recording bytes or hiding other drift', async () => {
    const oldQuery = 'query GetBoard { board { uuid boardType } }';
    const newQuery =
      'query GetBoard { board { sprayImport { wallUuid versionId detectionId stage queuePosition retryAt resetOfWallUuid } uuid boardType } }';
    const responseBody = { data: { board: { uuid: 'catalog-board', boardType: 'kilter' } } };
    await start({ mode: 'record', fresh: true });
    upstream.nextGraphqlResponse = { status: 200, body: responseBody };
    await postGraphql({ operationName: 'GetBoard', query: oldQuery, variables: {} });
    await stop();
    const entry = readScreenshotFixtureManifest(fixturesDir)!.graphql[0];
    const before = readFileSync(join(fixturesDir, entry.file), 'utf8');
    await start({ mode: 'replay' });
    expect(await (await postGraphql({ operationName: 'GetBoard', query: oldQuery, variables: {} })).json()).toEqual(
      responseBody,
    );
    expect(await (await postGraphql({ operationName: 'GetBoard', query: newQuery, variables: {} })).json()).toEqual({
      data: { board: { ...responseBody.data.board, sprayImport: null } },
    });
    expect(await (await postGraphql({ operationName: 'GetBoard', query: oldQuery, variables: {} })).json()).toEqual(
      responseBody,
    );
    await postGraphql({
      operationName: 'GetBoard',
      query: newQuery.replace('uuid boardType', 'uuid boardType name'),
      variables: {},
    });
    expect(hasLine('reason=document-changed')).toBe(true);
    expect(readFileSync(join(fixturesDir, entry.file), 'utf8')).toBe(before);
  });

  it('replays GetSession’s isPermanent only from the same set’s JoinSession reply for that session (#6591)', async () => {
    const oldQuery = 'query GetSession($sessionId: ID!) { session(sessionId: $sessionId) { id name isPublic } }';
    const newQuery = oldQuery.replace('isPublic', 'isPublic isPermanent');
    const joinQuery =
      'mutation JoinSession($sessionId: ID!, $boardPath: String!) { joinSession(sessionId: $sessionId, boardPath: $boardPath) { id isPermanent } }';
    const crew = { id: 'crew-session', name: 'Kilter crew', isPublic: false };
    const solo = { id: 'solo-session', name: 'Solo', isPublic: false };
    await start({ mode: 'record', fresh: true });
    upstream.nextGraphqlResponse = { status: 200, body: { data: { session: crew } } };
    await postGraphql({ operationName: 'GetSession', query: oldQuery, variables: { sessionId: crew.id } });
    upstream.nextGraphqlResponse = { status: 200, body: { data: { session: solo } } };
    await postGraphql({ operationName: 'GetSession', query: oldQuery, variables: { sessionId: solo.id } });
    upstream.nextGraphqlResponse = { status: 200, body: { data: { joinSession: { id: crew.id, isPermanent: true } } } };
    await postGraphql({
      operationName: 'JoinSession',
      query: joinQuery,
      variables: { sessionId: crew.id, boardPath: 'kilter/8/25/26/40' },
    });
    await stop();
    const manifest = readScreenshotFixtureManifest(fixturesDir)!;
    expect(manifest.graphql.map((recorded) => recorded.operationName).sort()).toEqual([
      'GetSession',
      'GetSession',
      'JoinSession',
    ]);
    const before = manifest.graphql.map((recorded) => readFileSync(join(fixturesDir, recorded.file), 'utf8'));
    await start({ mode: 'replay' });

    const crewReply = await postGraphql({
      operationName: 'GetSession',
      query: newQuery,
      variables: { sessionId: crew.id },
    });
    expect(await crewReply.json()).toEqual({ data: { session: { ...crew, isPermanent: true } } });
    expect(hasLine('reason=document-changed')).toBe(false);

    // No JoinSession reply recorded this session's permanence: still a miss.
    const soloReply = await postGraphql({
      operationName: 'GetSession',
      query: newQuery,
      variables: { sessionId: solo.id },
    });
    expect(await soloReply.json()).toMatchObject({ errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] });
    expect(hasLine('reason=document-changed')).toBe(true);
    expect(manifest.graphql.map((recorded) => readFileSync(join(fixturesDir, recorded.file), 'utf8'))).toEqual(before);
  });

  describe('record mode', () => {
    const profileQuery = 'query GetProfile { profile { id email displayName avatarUrl } }';
    const profileBody = {
      data: {
        profile: {
          id: ACCOUNT_USER_ID,
          email: ACCOUNT_EMAIL,
          displayName: 'Test User',
          avatarUrl: 'https://cdn/own.jpg',
        },
      },
    };

    it('binds a cached native session from its upstream authenticated profile before persisting it', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 200, body: profileBody };
      await postGraphql({ operationName: 'GetProfile', query: profileQuery });
      await stop();
      const manifest = readScreenshotFixtureManifest(fixturesDir);
      expect(manifest).toMatchObject({ accountUserId: ACCOUNT_USER_ID, accountEmail: ACCOUNT_EMAIL });
      const contents = readFileSync(join(fixturesDir, manifest!.graphql[0].file), 'utf8');
      expect(contents).toContain('Test User');
      expect(contents).toContain('https://cdn/own.jpg');
      expect(contents).not.toContain(UPSTREAM_JWT);
      expect(contents).not.toContain(UPSTREAM_JWT_PAYLOAD);
    });

    it.each([
      ['public alias', 'query GetProfile { profile: publicProfile(userId: "other") { id email } }', profileBody],
      ['email alias', 'query GetProfile { profile { id email: displayName } }', profileBody],
      ['id alias', 'query GetProfile { profile { id: displayName email } }', profileBody],
      ['mismatched subject', profileQuery, { data: { profile: { id: 'another-account', email: ACCOUNT_EMAIL } } }],
      ['partial error', profileQuery, { ...profileBody, errors: [{ message: 'unavailable' }] }],
      ['missing email', profileQuery, { data: { profile: { id: ACCOUNT_USER_ID } } }],
    ])('does not bind cached account metadata from %s', async (_description, query, body) => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 200, body };
      await postGraphql({ operationName: 'GetProfile', query });
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)).toMatchObject({ accountUserId: '', accountEmail: '' });
    });

    it('refuses to mix a second cached account into an established recording', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 200, body: profileBody };
      await postGraphql({ operationName: 'GetProfile', query: profileQuery });
      const secondId = 'aaaa1111-2222-3333-4444-555555555555';
      const secondToken = `header.${base64Url(JSON.stringify({ sub: secondId }))}.signature`;
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: { profile: { id: secondId, email: 'second@example.com' } } },
      };
      await fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secondToken}` },
        body: JSON.stringify({ operationName: 'GetProfile', query: profileQuery }),
      });
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)).toMatchObject({
        accountUserId: ACCOUNT_USER_ID,
        accountEmail: ACCOUNT_EMAIL,
      });
      expect(hasLine('recording-account-mismatch')).toBe(true);
      expect(
        listFixtureFiles(fixturesDir).some((file) =>
          readFileSync(join(fixturesDir, file), 'utf8').includes('second@example.com'),
        ),
      ).toBe(false);
    });

    it('redacts a cached session token payload even without an auth proxy request', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: { syncTicks: { documents: [{ note: UPSTREAM_JWT_PAYLOAD }] } } },
      };
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY });
      await stop();
      expect(hasLine('REDACTED graphql SyncTicks')).toBe(true);
      expect(listFixtureFiles(fixturesDir).filter((file) => file.startsWith('graphql/'))).toHaveLength(0);
    });

    it('rejects second-account data before a profile request or upstream call', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 200, body: profileBody };
      await postGraphql({ operationName: 'GetProfile', query: profileQuery });
      const before = upstream.graphqlRequests.length;
      const secondToken = `header.${base64Url(JSON.stringify({ sub: 'second-account' }))}.signature`;
      const response = await fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secondToken}` },
        body: JSON.stringify({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY }),
      });
      expect(await response.json()).toHaveProperty('errors');
      await stop();
      expect(upstream.graphqlRequests).toHaveLength(before);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql.map((entry) => entry.operationName)).toEqual([
        'GetProfile',
      ]);
      expect(hasLine('recording-account-mismatch')).toBe(true);
    });

    it('keeps a cached identity when the auth proxy signs in another account', async () => {
      await start({ mode: 'record', fresh: true });
      const secondId = 'aaaa1111-2222-3333-4444-555555555555';
      const secondToken = `header.${base64Url(JSON.stringify({ sub: secondId }))}.signature`;
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: { profile: { id: secondId, email: 'second@example.com' } } },
      };
      await fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secondToken}` },
        body: JSON.stringify({ operationName: 'GetProfile', query: profileQuery }),
      });
      await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)).toMatchObject({
        accountUserId: secondId,
        accountEmail: 'second@example.com',
      });
      expect(hasLine('NativeAuth')).toBe(true);
      expect(hasLine('recording-account-mismatch')).toBe(true);
    });

    it('refuses another profile while a cached subject is in flight without trusting either identity', async () => {
      await start({ mode: 'record', fresh: true });
      let releaseResponse!: () => void;
      upstream.nextGraphqlBarrier = new Promise<void>((resolve) => {
        releaseResponse = resolve;
      });
      const secondToken = `header.${base64Url(JSON.stringify({ sub: 'second-account' }))}.signature`;
      const pending = fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secondToken}` },
        body: JSON.stringify({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY }),
      });
      try {
        await expect.poll(() => upstream.graphqlRequests.length).toBe(1);
        upstream.nextGraphqlResponse = { status: 200, body: profileBody };
        const profileResponse = await postGraphql({ operationName: 'GetProfile', query: profileQuery });
        expect(await profileResponse.json()).toHaveProperty('errors');
      } finally {
        releaseResponse();
        await pending;
      }
      await stop();
      expect(readScreenshotFixtureManifest(fixturesDir)).toMatchObject({ accountUserId: '', accountEmail: '' });
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql.map((entry) => entry.operationName)).toEqual([
        'SyncTicks',
      ]);
      expect(hasLine('recording-account-mismatch')).toBe(true);
    });

    it('refuses mixed bearer subjects even when neither account requests its profile', async () => {
      await start({ mode: 'record', fresh: true });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY });
      const before = upstream.graphqlRequests.length;
      const response = await fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer header.${base64Url(JSON.stringify({ sub: 'another-account' }))}.signature`,
        },
        body: JSON.stringify({
          operationName: 'SyncTicks',
          query: SYNC_TICKS_QUERY,
          variables: { cursor: { different: true } },
        }),
      });
      expect(await response.json()).toHaveProperty('errors');
      await stop();
      expect(upstream.graphqlRequests).toHaveLength(before);
      expect(readScreenshotFixtureManifest(fixturesDir)).toMatchObject({ accountUserId: '', accountEmail: '' });
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(1);
      expect(hasLine('recording-account-mismatch')).toBe(true);
    });

    it('records a graphql response, an auth proxy and a redirected asset without persisting a token', async () => {
      await start({ mode: 'record', fresh: true });

      const credentials = await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });
      expect(credentials.status).toBe(200);
      expect(await credentials.json()).toMatchObject({ jwt: UPSTREAM_JWT });

      const graphql = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY,
        variables: { cursor: null },
      });
      expect(graphql.status).toBe(200);
      expect(await graphql.json()).toEqual(SYNC_TICKS_RESPONSE);
      // The app's own headers reach the upstream, so a recording runs as the
      // signed-in account rather than anonymously.
      expect(upstream.graphqlRequests[0].authorization).toBe(`Bearer ${UPSTREAM_JWT}`);

      const avatar = await fetch(`${backendOrigin}/static/avatars/marco.jpg?v=3&size=128`);
      expect(avatar.status).toBe(200);
      expect(Buffer.from(await avatar.arrayBuffer())).toEqual(AVATAR_BYTES);
      expect(upstream.staticRequestPaths).toContain('/cdn/redirected-avatar.jpg');

      await stop();

      const manifest = readScreenshotFixtureManifest(fixturesDir);
      expect(manifest).not.toBeNull();
      expect(validateScreenshotFixtureManifest(manifest).ok).toBe(true);
      expect(manifest?.accountEmail).toBe(ACCOUNT_EMAIL);
      // The id out of the live jwt, never the jwt itself.
      expect(manifest?.accountUserId).toBe(ACCOUNT_USER_ID);
      // frozenNow is a FLOOR: rewriteManifest bumps it past any response
      // recorded after it. This fixture's own recordedAt is the real wall
      // clock (new Date().toISOString()), always later than the fixed
      // FROZEN_NOW test constant above — so assert the invariant the feature
      // actually guarantees, not an exact value that would race the clock.
      const recordedFixture = JSON.parse(readFileSync(join(fixturesDir, manifest?.graphql[0].file ?? ''), 'utf8')) as {
        recordedAt: string;
      };
      expect(Date.parse(manifest?.frozenNow ?? '')).toBeGreaterThanOrEqual(Date.parse(FROZEN_NOW));
      expect(Date.parse(manifest?.frozenNow ?? '')).toBeGreaterThan(Date.parse(recordedFixture.recordedAt));
      expect(manifest?.graphql).toHaveLength(1);
      expect(manifest?.graphql[0].operationName).toBe('SyncTicks');
      // Keyed by the ORIGINAL path + sorted query, not the CDN URL it followed.
      expect(manifest?.static[0].path).toBe('/static/avatars/marco.jpg');
      expect(manifest?.static[0].query).toBe('size=128&v=3');
      expect(manifest?.static[0].contentType).toContain('image/jpeg');

      const files = listFixtureFiles(fixturesDir);
      expect(files).toContain('manifest.json');
      expect(files.some((file) => file.startsWith('graphql/SyncTicks/'))).toBe(true);
      expect(files.some((file) => file.startsWith('static/') && file.endsWith('.jpg'))).toBe(true);
      // 16 hex chars of the variables hash — matching the static key length,
      // not the shorter 12-char hash the log lines display.
      const graphqlFixtureBasename = (manifest?.graphql[0].file ?? '').split('/').pop();
      expect(graphqlFixtureBasename).toMatch(/^[0-9a-f]{16}\.json$/);

      // The disk grep: nothing under the fixtures dir may carry a live token or
      // a forwarded credential header.
      for (const file of files) {
        const contents = readFileSync(join(fixturesDir, file), 'utf8');
        expect(contents, `${file} leaked the jwt`).not.toContain(UPSTREAM_JWT);
        // Not just the whole token: its payload segment alone would be a
        // decodable copy of the live session.
        expect(contents, `${file} leaked the jwt payload`).not.toContain(UPSTREAM_JWT_PAYLOAD);
        expect(contents, `${file} leaked the refresh token`).not.toContain(UPSTREAM_REFRESH_TOKEN);
        expect(contents.toLowerCase(), `${file} persisted an authorization header`).not.toContain('authorization');
        expect(contents.toLowerCase(), `${file} persisted a cookie header`).not.toContain('cookie');
      }

      expect(hasLine('RECORDED graphql SyncTicks')).toBe(true);
      expect(hasLine('RECORDED static /static/avatars/marco.jpg?size=128&v=3')).toBe(true);
    });

    // The recorded set is committed to a PUBLIC repo and this capture walks
    // public feeds. A real climber's name that reaches disk here is the only
    // failure in this file a re-record cannot undo — it is already in git
    // history by then.
    it('replaces every other climber’s name, handle and avatar before writing, and logs it', async () => {
      await start({ mode: 'record', fresh: true });
      await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });

      upstream.nextGraphqlResponse = {
        status: 200,
        body: {
          data: {
            sessionGroupedFeed: {
              sessions: [
                {
                  sessionId: 's1',
                  participants: [
                    { userId: ACCOUNT_USER_ID, displayName: 'Test User', avatarUrl: 'https://cdn/own.jpg' },
                    {
                      userId: 'aaaa1111-2222-3333-4444-555555555555',
                      displayName: 'Xin Wei Chow',
                      avatarUrl: 'https://cdn/xin.jpg',
                    },
                  ],
                  featuredBeta: { betaLink: { climbUuid: 'c1', foreignUsername: 'kilter.kroz' } },
                },
              ],
            },
          },
        },
      };
      await postGraphql({
        operationName: 'Feed',
        query: 'query Feed { sessionGroupedFeed { sessions { sessionId } } }',
        variables: {},
      });
      await stop();

      const manifest = readScreenshotFixtureManifest(fixturesDir);
      const recorded = readFileSync(join(fixturesDir, manifest?.graphql[0].file ?? ''), 'utf8');
      expect(recorded).not.toContain('Xin Wei Chow');
      expect(recorded).not.toContain('https://cdn/xin.jpg');
      expect(recorded).not.toContain('kilter.kroz');
      // Our own account is still the real one — the screenshots show a real
      // signed-in user.
      expect(recorded).toContain('Test User');
      expect(recorded).toContain('https://cdn/own.jpg');
      // Two people rewritten: the stranger, and the beta video's author.
      expect(hasLine('PSEUDONYMISED graphql Feed')).toBe(true);
      expect(hasLine('persons=2')).toBe(true);
      // Never a capture failure.
      expect(findScreenshotBackendProblems(logLines.join('\n'), { mode: 'record' })).toEqual([]);
    });

    it('keeps the real names when --no-pseudonymise asked for them', async () => {
      await start({ mode: 'record', fresh: true, pseudonymise: false });
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: { feed: [{ userId: 'aaaa1111-2222-3333-4444-555555555555', displayName: 'Xin Wei Chow' }] } },
      };
      await postGraphql({ operationName: 'Feed', query: 'query Feed { feed { userId } }', variables: {} });
      await stop();

      const manifest = readScreenshotFixtureManifest(fixturesDir);
      expect(readFileSync(join(fixturesDir, manifest?.graphql[0].file ?? ''), 'utf8')).toContain('Xin Wei Chow');
      expect(hasLine('PSEUDONYMISED')).toBe(false);
    });

    it('uses the validated manifest allowlist while continuing to sanitize unrelated users', async () => {
      await start({ mode: 'record', fresh: true });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: {} });
      await stop();
      const manifest = readScreenshotFixtureManifest(fixturesDir)!;
      const approvedId = '33333333-3333-4333-8333-333333333333';
      manifest.approvedTestUserIds = [approvedId];
      writeFileSync(join(fixturesDir, 'manifest.json'), JSON.stringify(manifest));
      await start({ mode: 'record' });
      upstream.nextGraphqlResponse = {
        status: 200,
        body: {
          data: {
            feed: [
              { userId: approvedId, displayName: 'Approved Test Climber', avatarUrl: 'https://cdn/approved.jpg' },
              {
                userId: '44444444-4444-4444-8444-444444444444',
                displayName: 'Unrelated Climber',
                avatarUrl: 'https://cdn/other.jpg',
              },
            ],
          },
        },
      };
      await postGraphql({
        operationName: 'Feed',
        query: 'query Feed { feed { userId displayName avatarUrl } }',
        variables: {},
      });
      await stop();
      const updated = readScreenshotFixtureManifest(fixturesDir)!;
      const entry = updated.graphql.find((fixture) => fixture.operationName === 'Feed')!;
      const recorded = readFileSync(join(fixturesDir, entry.file), 'utf8');
      expect(recorded).toContain('Approved Test Climber');
      expect(recorded).toContain('https://cdn/approved.jpg');
      expect(recorded).not.toContain('Unrelated Climber');
      expect(recorded).not.toContain('https://cdn/other.jpg');
      expect(updated.approvedTestUserIds).toEqual([approvedId]);
    });

    it('keeps the first recording and logs a DUP for a repeat', async () => {
      await start({ mode: 'record', fresh: true });
      const request = { operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } };
      await postGraphql(request);
      upstream.nextGraphqlResponse = { status: 200, body: { data: { syncTicks: { documents: [{ uuid: 'later' }] } } } };
      await postGraphql(request);
      await stop();

      expect(hasLine('DUP graphql SyncTicks')).toBe(true);
      const manifest = readScreenshotFixtureManifest(fixturesDir);
      expect(manifest?.graphql).toHaveLength(1);
      const fixture = JSON.parse(readFileSync(join(fixturesDir, manifest?.graphql[0].file ?? ''), 'utf8')) as {
        response: unknown;
      };
      expect(fixture.response).toEqual(SYNC_TICKS_RESPONSE);
    });

    it('records nothing when the upstream answers a 500', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 500, body: { errors: [{ message: 'boom' }] } };
      const response = await postGraphql({
        operationName: 'Feed',
        query: 'query Feed { feed { uuid } }',
        variables: {},
      });
      expect(response.status).toBe(500);
      await stop();

      expect(hasLine('UPSTREAM-ERROR graphql Feed status=500')).toBe(true);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(0);
    });

    it('records nothing when the upstream answers 200 with INTERNAL_SERVER_ERROR', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: null, errors: [{ message: 'boom', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] },
      };
      await postGraphql({ operationName: 'Feed', query: 'query Feed { feed { uuid } }', variables: {} });
      await stop();

      expect(hasLine('UPSTREAM-ERROR graphql Feed code=INTERNAL_SERVER_ERROR')).toBe(true);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(0);
    });

    it('refuses to write a fixture whose body carries the live jwt', async () => {
      await start({ mode: 'record', fresh: true });
      await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });
      upstream.nextGraphqlResponse = { status: 200, body: { data: { me: { sessionToken: UPSTREAM_JWT } } } };
      await postGraphql({ operationName: 'Me', query: 'query Me { me { sessionToken } }', variables: {} });
      const stats = backend?.stats();
      await stop();

      expect(hasLine('REDACTED graphql Me')).toBe(true);
      expect(stats?.redacted).toBe(1);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(0);
      for (const file of listFixtureFiles(fixturesDir)) {
        expect(readFileSync(join(fixturesDir, file), 'utf8')).not.toContain(UPSTREAM_JWT);
      }
    });

    it('refuses to write a fixture whose variables carry a sensitive key, at any depth', async () => {
      await start({ mode: 'record', fresh: true });
      await postGraphql({
        operationName: 'LinkBoardAccount',
        query: 'mutation LinkBoardAccount($input: LinkBoardAccountInput!) { linkBoardAccount(input: $input) { ok } }',
        variables: { input: { username: 'marco', password: 'hunter2' } },
      });
      const stats = backend?.stats();
      await stop();

      expect(hasLine('REDACTED graphql LinkBoardAccount')).toBe(true);
      expect(stats?.redacted).toBe(1);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(0);
      expect(listFixtureFiles(fixturesDir).some((file) => file.startsWith('graphql/'))).toBe(false);
    });

    it('redacts a per-run push token instead of refusing the fixture, and still replays it', async () => {
      const registerQuery =
        'mutation RegisterToken($sessionId: ID!, $token: String!) { registerActivityPushToken(sessionId: $sessionId, token: $token) { ok } }';
      const registerResponse = { data: { registerActivityPushToken: { ok: true } } };

      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = { status: 200, body: registerResponse };
      await postGraphql({
        operationName: 'RegisterToken',
        query: registerQuery,
        variables: { sessionId: 'session-1', token: 'apns-abc' },
      });
      const stats = backend?.stats();
      await stop();

      // The APNs token is a client-generated per-run value, not a login secret:
      // refusing the fixture over it would mean this mutation could never be
      // recorded at all.
      expect(hasLine('REDACTED graphql RegisterToken')).toBe(false);
      expect(stats?.redacted).toBe(0);

      const manifest = readScreenshotFixtureManifest(fixturesDir);
      expect(manifest?.graphql).toHaveLength(1);
      const fixture = JSON.parse(readFileSync(join(fixturesDir, manifest?.graphql[0].file ?? ''), 'utf8')) as {
        variables: { sessionId: string; token: string };
      };
      expect(fixture.variables.token).toBe('<redacted:per-run>');
      expect(fixture.variables.sessionId).toBe('session-1');
      for (const file of listFixtureFiles(fixturesDir)) {
        expect(readFileSync(join(fixturesDir, file), 'utf8'), `${file} leaked the push token`).not.toContain(
          'apns-abc',
        );
      }

      // The next run mints a different token; the key ignores it, so the
      // recorded answer still comes back.
      await start({ mode: 'replay' });
      const replayed = await postGraphql({
        operationName: 'RegisterToken',
        query: registerQuery,
        variables: { sessionId: 'session-1', token: 'apns-a-different-run' },
      });
      expect(replayed.status).toBe(200);
      expect(await replayed.json()).toEqual(registerResponse);
      expect(hasLine('HIT graphql RegisterToken')).toBe(true);
    });

    it('treats a malicious operationName as anonymous rather than writing outside the fixtures dir', async () => {
      await start({ mode: 'record', fresh: true });
      // An anonymous query text, so a rejected operationName has nothing to
      // fall back to and the request is reported as nameless — not written
      // under a directory named `../../escape`.
      const response = await postGraphql({
        operationName: '../../escape',
        query: '{ climbs { uuid } }',
        variables: {},
      });
      expect(response.status).toBe(200);
      await stop();

      expect(hasLine('UPSTREAM-ERROR graphql anonymous status=200')).toBe(true);
      expect(readScreenshotFixtureManifest(fixturesDir)?.graphql).toHaveLength(0);
      expect(listFixtureFiles(fixturesDir)).toEqual(['manifest.json']);
      // Nothing escaped the temp fixtures dir: no sibling `escape` directory.
      expect(existsSync(resolve(fixturesDir, '..', 'escape'))).toBe(false);
    });

    it('notes a fixture size using the bytes actually written to disk, not the compact string length', async () => {
      await start({ mode: 'record', fresh: true });
      const bigValue = 'x'.repeat(FIXTURE_SIZE_NOTE_BYTES + 1024);
      await postGraphql({
        operationName: 'BigPayload',
        query: 'query BigPayload { ok }',
        variables: { note: bigValue },
      });
      await stop();

      const manifest = readScreenshotFixtureManifest(fixturesDir);
      const fixtureFile = manifest?.graphql.find((entry) => entry.operationName === 'BigPayload')?.file ?? '';
      const diskFixture: unknown = JSON.parse(readFileSync(join(fixturesDir, fixtureFile), 'utf8'));
      const writtenBytes = Buffer.byteLength(JSON.stringify(diskFixture, null, 2));
      const compactLength = JSON.stringify(diskFixture).length;
      // The pretty-printed bytes actually on disk, not the compact length —
      // the two differ once indentation is counted.
      expect(writtenBytes).not.toBe(compactLength);
      expect(hasLine(fixtureSizeNote(writtenBytes))).toBe(true);
    });
  });

  describe('replay mode', () => {
    beforeEach(async () => {
      await start({ mode: 'record', fresh: true });
      await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } });
      await fetch(`${backendOrigin}/static/avatars/marco.jpg?v=3&size=128`);
      await stop();
      await start({ mode: 'replay' });
    });

    it('answers a recorded operation from disk and makes no outbound request', async () => {
      const requestsBefore = upstream.graphqlRequests.length;
      const response = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY,
        variables: { cursor: null },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(SYNC_TICKS_RESPONSE);
      expect(upstream.graphqlRequests).toHaveLength(requestsBefore);
      expect(hasLine('HIT graphql SyncTicks')).toBe(true);
      expect(backend?.stats().hits).toBeGreaterThan(0);
    });

    it('caches a hot fixture body on first replay hit and does not re-read the file afterward', async () => {
      const first = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY,
        variables: { cursor: null },
      });
      expect(await first.json()).toEqual(SYNC_TICKS_RESPONSE);

      const entry = readScreenshotFixtureManifest(fixturesDir)?.graphql.find(
        (graphqlEntry) => graphqlEntry.operationName === 'SyncTicks',
      );
      const fixturePath = join(fixturesDir, entry?.file ?? '');
      const onDiskFixture: Record<string, unknown> = JSON.parse(readFileSync(fixturePath, 'utf8'));
      const mutatedResponse = { data: { syncTicks: { documents: [{ uuid: 'mutated-after-cache' }] } } };
      // Mutate the file on disk directly, bypassing the server. If the second
      // request re-read it, it would see this; the cache means it can't.
      writeFileSync(fixturePath, JSON.stringify({ ...onDiskFixture, response: mutatedResponse }), 'utf8');

      const second = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY,
        variables: { cursor: null },
      });
      expect(await second.json()).toEqual(SYNC_TICKS_RESPONSE);
    });

    it('hits the same fixture when only the document whitespace changed', async () => {
      const response = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY.replace(/\s+/g, ' '),
        variables: { cursor: null },
      });
      expect(await response.json()).toEqual(SYNC_TICKS_RESPONSE);
      expect(hasLine('HIT graphql SyncTicks')).toBe(true);
    });

    it('reports document-changed, not no-fixture, when the selection set moved', async () => {
      const response = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY.replace('documents', 'documents hasMore'),
        variables: { cursor: null },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }],
      });
      expect(hasLine('reason=document-changed')).toBe(true);
    });

    it('answers a miss with 200 and a GraphQL error, never a 5xx', async () => {
      const response = await postGraphql({
        operationName: 'NeverRecorded',
        query: 'query NeverRecorded { ok }',
        variables: {},
      });
      // A 5xx here would flip the app's connectivity store into "backend
      // unreachable" and put an offline banner over the screen being captured.
      expect(response.status).toBe(200);
      const body = (await response.json()) as { errors: Array<{ message: string; extensions: { code: string } }> };
      expect(body.errors[0].extensions.code).toBe('SCREENSHOT_FIXTURE_MISS');
      expect(body.errors[0].message).toContain('NeverRecorded');
      expect(hasLine('reason=no-fixture')).toBe(true);
    });

    it('names an anonymous operation as its own miss reason', async () => {
      const response = await postGraphql({ query: '{ climbs { uuid } }', variables: {} });
      expect(response.status).toBe(200);
      expect(hasLine('reason=anonymous-operation')).toBe(true);
    });

    it('refuses a batched request rather than guessing', async () => {
      const response = await fetch(`${backendOrigin}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([{ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY }]),
      });
      expect(response.status).toBe(400);
      expect(hasLine('MISS route POST /graphql (batched)')).toBe(true);
    });

    it('signs in the recorded account with synthetic tokens and rejects any other', async () => {
      const accepted = await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'anything' }),
      });
      expect(accepted.status).toBe(200);
      const session = (await accepted.json()) as { jwt: string; refreshToken: string; expiresAt: string };
      // A decodable jwt SHAPE: the app reads its own user id back out of this
      // token, and anything but three segments reads to it as "no id".
      expect(session.jwt.split('.')).toHaveLength(3);
      expect(subjectFromJwt(session.jwt)).toBe(ACCOUNT_USER_ID);
      expect(session.refreshToken).toBe('screenshot-replay-refresh');
      expect(Date.parse(session.expiresAt)).toBeGreaterThan(Date.now());
      expect(session.jwt).not.toContain(UPSTREAM_JWT);
      // Well clear of the app's own 24h isTokenExpiringSoon threshold
      // (packages/mobile/src/lib/auth-store.ts) — a 24h expiry here would read
      // as "expiring soon" on the very first check and loop the capture into
      // a refresh on every request.
      expect(Date.parse(session.expiresAt)).toBeGreaterThan(Date.now() + 48 * 60 * 60 * 1000);
      expect(hasLine('HIT auth credentials')).toBe(true);

      const refreshed = await fetch(`${backendOrigin}/auth/native/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'screenshot-replay-refresh' }),
      });
      expect(refreshed.status).toBe(200);
      const refreshedSession = (await refreshed.json()) as { jwt: string; refreshToken: string };
      expect(refreshedSession.refreshToken).toBe('screenshot-replay-refresh');
      expect(subjectFromJwt(refreshedSession.jwt)).toBe(ACCOUNT_USER_ID);
      expect(hasLine('HIT auth refresh')).toBe(true);

      const rejected = await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'someone@else.com', password: 'anything' }),
      });
      expect(rejected.status).toBe(401);
      expect(hasLine('MISS auth email=someone@else.com expected=shots@boardsesh.com')).toBe(true);
    });

    it('serves a recorded asset with its recorded content type, in any parameter order', async () => {
      const response = await fetch(`${backendOrigin}/static/avatars/marco.jpg?size=128&v=3`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('image/jpeg');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(AVATAR_BYTES);
      expect(hasLine('HIT static /static/avatars/marco.jpg?size=128&v=3')).toBe(true);
    });

    it('404s an asset nobody recorded', async () => {
      const response = await fetch(`${backendOrigin}/static/avatars/nobody.jpg`);
      expect(response.status).toBe(404);
      expect(hasLine('MISS static /static/avatars/nobody.jpg')).toBe(true);
    });

    it('answers a miss, not a 500, when a fixture disappears after startup', async () => {
      const manifest = readScreenshotFixtureManifest(fixturesDir);
      rmSync(join(fixturesDir, manifest?.graphql[0].file ?? ''));

      const response = await postGraphql({
        operationName: 'SyncTicks',
        query: SYNC_TICKS_QUERY,
        variables: { cursor: null },
      });
      // A 5xx would flip the app into "backend unreachable" and hide the very
      // thing the log is reporting.
      expect(response.status).toBe(200);
      const body = (await response.json()) as { errors: Array<{ extensions: { code: string } }> };
      expect(body.errors[0].extensions.code).toBe('SCREENSHOT_FIXTURE_MISS');
      expect(hasLine('reason=unreadable-fixture')).toBe(true);

      rmSync(join(fixturesDir, manifest?.static[0].file ?? ''));
      const asset = await fetch(`${backendOrigin}/static/avatars/marco.jpg?size=128&v=3`);
      expect(asset.status).toBe(404);
      expect(hasLine('MISS static /static/avatars/marco.jpg?size=128&v=3')).toBe(true);
    });

    it('answers the health probe in the shape backend-reachability classifies as healthy', async () => {
      for (const path of ['/health', '/health/db']) {
        const response = await fetch(`${backendOrigin}${path}`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          status: 'healthy',
          database: { reachable: true },
          screenshotBackend: true,
        });
      }
    });

    it('404s an unknown route instead of quietly proxying it', async () => {
      const response = await fetch(`${backendOrigin}/api/v1/climbs`);
      expect(response.status).toBe(404);
      expect(hasLine('MISS route GET /api/v1/climbs')).toBe(true);
    });

    it('reports its counters over the status route', async () => {
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } });
      await postGraphql({ operationName: 'NeverRecorded', query: 'query NeverRecorded { ok }', variables: {} });
      const response = await fetch(`${backendOrigin}/__screenshot-backend/status`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        mode: 'replay',
        processInstanceId: expect.any(String),
        fixtureManifestSHA256: createHash('sha256')
          .update(readFileSync(join(fixturesDir, 'manifest.json')))
          .digest('hex'),
        hits: 1,
        misses: 1,
        recorded: 0,
        fixtures: { graphql: 1, static: 1 },
      });
    });

    it('reports the loaded manifest identity when the file changes after startup', async () => {
      const manifestPath = join(fixturesDir, 'manifest.json');
      const loadedManifestBytes = readFileSync(manifestPath);
      writeFileSync(manifestPath, Buffer.concat([loadedManifestBytes, Buffer.from('\n')]));
      const response = await fetch(`${backendOrigin}/__screenshot-backend/status`);
      expect(await response.json()).toMatchObject({
        fixtureManifestSHA256: createHash('sha256').update(loadedManifestBytes).digest('hex'),
      });
    });

    it('changes its process identity when a replay instance restarts', async () => {
      const originalIdentity = backend?.stats().processInstanceId;
      expect(originalIdentity).toMatch(/^[0-9a-f-]{36}$/);
      expect(backend?.stats().processInstanceId).toBe(originalIdentity);
      await stop();
      await start({ mode: 'replay' });
      expect(backend?.stats().processInstanceId).not.toBe(originalIdentity);
    });

    it.each(['ClimbStatsUpdated', 'AppBugReportChanged'])(
      'acks a graphql-ws handshake, pongs a ping, and stays silent on %s',
      async (operationName) => {
        const subscriptionQuery = `subscription ${operationName} { ok }`;
        const socket = new WebSocket(`${backendOrigin.replace('http://', 'ws://')}/graphql`, 'graphql-transport-ws');
        const received: Array<Record<string, unknown>> = [];
        await new Promise<void>((resolve, reject) => {
          socket.on('open', () => resolve());
          socket.on('error', reject);
        });
        socket.on('message', (frame) =>
          received.push(JSON.parse(Buffer.from(frame as Buffer).toString('utf8')) as Record<string, unknown>),
        );

        socket.send(JSON.stringify({ type: 'connection_init' }));
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(received).toEqual([{ type: 'connection_ack' }]);

        socket.send(JSON.stringify({ type: 'ping' }));
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(received[1]).toEqual({ type: 'pong' });

        socket.send(
          JSON.stringify({
            id: '1',
            type: 'subscribe',
            payload: { operationName, query: subscriptionQuery },
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 200));
        // Silence is the contract: the store screens render fine when the
        // subscription never emits, so an inert socket is the right fixture.
        expect(received).toHaveLength(2);
        expect(socket.readyState).toBe(WebSocket.OPEN);
        expect(hasLine('WS connection_init ack')).toBe(true);
        expect(hasLine(`WS subscribe ${operationName}`)).toBe(true);
        expect(backend?.stats().misses).toBe(0);
        socket.close();
      },
    );

    describe('WebSocket fixture replay', () => {
      const joinRequest = {
        operationName: 'JoinSession',
        query: 'mutation JoinSession($sessionId: ID!) { joinSession(sessionId: $sessionId) { id } }',
        variables: { sessionId: 'screenshot-session' },
      };
      const joinResponse = { data: { joinSession: { id: 'screenshot-session' } } };
      const queueRequest = {
        operationName: 'QueueUpdates',
        query:
          'subscription QueueUpdates($sessionId: ID!) { queueUpdates(sessionId: $sessionId) { __typename ... on FullSync { sequence state { sequence queue { uuid } } } } }',
        variables: { sessionId: 'screenshot-session' },
      };
      const queueResponse = {
        data: {
          queueUpdates: { __typename: 'FullSync', sequence: 1, state: { sequence: 1, queue: [{ uuid: 'queue-1' }] } },
        },
      };
      const sessionRequest = {
        operationName: 'SessionUpdates',
        query:
          'subscription SessionUpdates($sessionId: ID!) { sessionUpdates(sessionId: $sessionId) { __typename ... on SessionRosterSnapshot { users { id username } boardPath } } }',
        variables: { sessionId: 'screenshot-session' },
      };
      const sessionResponse = {
        data: { sessionUpdates: { __typename: 'SessionRosterSnapshot', users: [], boardPath: '/kilter' } },
      };

      const recordSnapshots = async (): Promise<void> => {
        await stop();
        await start({ mode: 'record' });
        for (const [request, response] of [
          [joinRequest, joinResponse],
          [queueRequest, queueResponse],
          [sessionRequest, sessionResponse],
        ] as const) {
          upstream.nextGraphqlResponse = { status: 200, body: response };
          await postGraphql(request);
        }
        await stop();
        await start({ mode: 'replay' });
      };

      it('replays queries and joins with next then complete without contacting the upstream', async () => {
        await recordSnapshots();
        const requestsBefore = upstream.graphqlRequests.length;
        const client = await openGraphqlSocket();
        for (const [request, response] of [
          [{ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } }, SYNC_TICKS_RESPONSE],
          [joinRequest, joinResponse],
        ] as const) {
          expect(await client.exchange({ id: 'request', type: 'subscribe', payload: request })).toEqual([
            { id: 'request', type: 'next', payload: response },
            { id: 'request', type: 'complete' },
          ]);
        }
        expect(upstream.graphqlRequests).toHaveLength(requestsBefore);
        expect(backend?.stats()).toMatchObject({ hits: 2, misses: 0 });
        expect(hasLine('HIT graphql JoinSession')).toBe(true);
        await client.close();
      });

      it('emits one snapshot per subscription, stays open, and repeats it after completion or reconnect', async () => {
        await recordSnapshots();
        const requestsBefore = upstream.graphqlRequests.length;
        for (let connection = 0; connection < 2; connection += 1) {
          const client = await openGraphqlSocket();
          for (const [request, response] of [
            [queueRequest, queueResponse],
            [sessionRequest, sessionResponse],
          ] as const) {
            const frame = { id: request.operationName, type: 'subscribe', payload: request };
            expect(await client.exchange(frame)).toEqual([{ id: frame.id, type: 'next', payload: response }]);
            expect(await client.exchange({ id: frame.id, type: 'complete' })).toEqual([]);
            expect(await client.exchange(frame)).toEqual([{ id: frame.id, type: 'next', payload: response }]);
          }
          expect(client.socket.readyState).toBe(WebSocket.OPEN);
          await client.close();
        }
        expect(upstream.graphqlRequests).toHaveLength(requestsBefore);
        expect(backend?.stats()).toMatchObject({ hits: 8, misses: 0 });
      });

      it('shares the HTTP response cache with WebSocket replay', async () => {
        const request = { operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } };
        expect(await (await postGraphql(request)).json()).toEqual(SYNC_TICKS_RESPONSE);
        const entry = readScreenshotFixtureManifest(fixturesDir)?.graphql.find(
          (candidate) => candidate.operationName === 'SyncTicks',
        );
        const fixturePath = join(fixturesDir, entry?.file ?? '');
        const fixture: Record<string, unknown> = JSON.parse(readFileSync(fixturePath, 'utf8'));
        writeFileSync(fixturePath, JSON.stringify({ ...fixture, response: { data: { changed: true } } }));
        const client = await openGraphqlSocket();
        expect(await client.exchange({ id: 'cached', type: 'subscribe', payload: request })).toEqual([
          { id: 'cached', type: 'next', payload: SYNC_TICKS_RESPONSE },
          { id: 'cached', type: 'complete' },
        ]);
        await client.close();
      });

      it.each(['QueueUpdates', 'SessionUpdates'])(
        'fails the capture gate for a missing %s snapshot',
        async (operationName) => {
          const request = operationName === 'QueueUpdates' ? queueRequest : sessionRequest;
          const client = await openGraphqlSocket();
          expect(await client.exchange({ id: 'missing', type: 'subscribe', payload: request })).toEqual([
            {
              id: 'missing',
              type: 'next',
              payload: { errors: [expect.objectContaining({ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } })] },
            },
          ]);
          expect(hasLine(`MISS graphql ${operationName}`)).toBe(true);
          expect(backend?.stats().misses).toBe(1);
          expect(findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' }).length).toBeGreaterThan(0);
          await client.close();
        },
      );

      it.each(['query', 'mutation', 'subscription'])(
        'reports document and variable mismatches for a %s',
        async (kind) => {
          await recordSnapshots();
          const resolveRequest = () => {
            if (kind === 'query') {
              return {
                operationName: 'SyncTicks',
                query: SYNC_TICKS_QUERY,
                variables: {
                  cursor: null,
                },
              };
            }
            if (kind === 'mutation') {
              return joinRequest;
            }
            return queueRequest;
          };
          const request = resolveRequest();
          const client = await openGraphqlSocket();
          for (const payload of [
            { ...request, query: `${request.query} fragment Changed on Query { changed }` },
            { ...request, variables: { unrecorded: true } },
          ]) {
            const id = String(client.received.length);
            const frames = await client.exchange({ id, type: 'subscribe', payload });
            expect(frames[0]).toMatchObject({
              id,
              type: 'next',
              payload: { errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] },
            });
            expect(frames).toHaveLength(kind === 'subscription' ? 1 : 2);
          }
          expect(hasLine('reason=document-changed')).toBe(true);
          expect(hasLine('reason=no-fixture')).toBe(true);
          expect(backend?.stats().misses).toBe(2);
          await client.close();
        },
      );

      it('keeps record-mode WebSockets inert even when a snapshot fixture exists', async () => {
        await recordSnapshots();
        await stop();
        await start({ mode: 'record' });
        const requestsBefore = upstream.graphqlRequests.length;
        const client = await openGraphqlSocket();
        expect(await client.exchange({ id: 'record', type: 'subscribe', payload: queueRequest })).toEqual([]);
        expect(upstream.graphqlRequests).toHaveLength(requestsBefore);
        expect(backend?.stats()).toMatchObject({ hits: 0, misses: 0, recorded: 0 });
        await client.close();
      });

      it.each(['ClimbStatsUpdated', 'AppBugReportChanged'])(
        'does not hide a required subscription behind the passive %s name',
        async (operationName) => {
          const client = await openGraphqlSocket();
          const frames = await client.exchange({
            id: 'mismatch',
            type: 'subscribe',
            payload: { ...queueRequest, operationName },
          });
          expect(frames[0]).toMatchObject({
            type: 'next',
            payload: { errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] },
          });
          expect(backend?.stats().misses).toBe(1);
          await client.close();
        },
      );

      const privacyRequest = { query: 'subscription PrivacyChanged { privacyChanged }', variables: {} };

      // The app no longer subscribes to PrivacyChanged, so even the exact document
      // gets no special treatment when it has no recording.
      it.each([
        privacyRequest,
        { ...privacyRequest, variables: undefined },
        { ...privacyRequest, query: 'query PrivacyChanged { privacyChanged }' },
        { ...privacyRequest, query: 'subscription PrivacyChanged { changed: privacyChanged }' },
        { ...privacyRequest, query: 'subscription PrivacyChanged { privacyChanged otherField }' },
        { ...privacyRequest, variables: { changed: true } },
        { ...queueRequest, operationName: 'PrivacyChanged' },
      ])('treats an unrecorded privacy stream as a fixture miss: %j', async (payload) => {
        const client = await openGraphqlSocket();
        expect((await client.exchange({ id: 'privacy-drift', type: 'subscribe', payload }))[0]).toMatchObject({
          type: 'next',
          payload: { errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] },
        });
        expect(backend?.stats().misses).toBe(1);
        await client.close();
      });

      it('replays recorded privacy events and refuses document or variable drift', async () => {
        const response = { data: { privacyChanged: true } };
        await stop();
        await start({ mode: 'record' });
        upstream.nextGraphqlResponse = { status: 200, body: response };
        await postGraphql(privacyRequest);
        await stop();
        await start({ mode: 'replay' });
        const client = await openGraphqlSocket();
        expect(await client.exchange({ id: 'privacy-recorded', type: 'subscribe', payload: privacyRequest })).toEqual([
          { id: 'privacy-recorded', type: 'next', payload: response },
        ]);
        for (const [index, payload] of [
          { ...privacyRequest, query: 'subscription PrivacyChanged { changed: privacyChanged }' },
          { ...privacyRequest, variables: { changed: true } },
        ].entries()) {
          expect(
            (await client.exchange({ id: `privacy-drift-${index}`, type: 'subscribe', payload }))[0],
          ).toMatchObject({
            type: 'next',
            payload: { errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] },
          });
        }
        expect(backend?.stats()).toMatchObject({ hits: 1, misses: 2 });
        await client.close();
      });

      it('validates recorded passive subscriptions instead of silently accepting changed variables', async () => {
        const request = {
          operationName: 'ClimbStatsUpdated',
          query:
            'subscription ClimbStatsUpdated($boardType: String!) { climbStatsUpdated(boardType: $boardType) { climbUuid } }',
          variables: { boardType: 'kilter' },
        };
        const response = { data: { climbStatsUpdated: { climbUuid: 'climb-1' } } };
        await stop();
        await start({ mode: 'record' });
        upstream.nextGraphqlResponse = { status: 200, body: response };
        await postGraphql(request);
        await stop();
        await start({ mode: 'replay' });
        const client = await openGraphqlSocket();
        expect(await client.exchange({ id: 'recorded', type: 'subscribe', payload: request })).toEqual([
          { id: 'recorded', type: 'next', payload: response },
        ]);
        const frames = await client.exchange({
          id: 'changed',
          type: 'subscribe',
          payload: { ...request, variables: { boardType: 'tension' } },
        });
        expect(frames[0]).toMatchObject({
          type: 'next',
          payload: { errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] },
        });
        expect(backend?.stats()).toMatchObject({ hits: 1, misses: 1 });
        await client.close();
      });

      it.each([
        { id: 12, type: 'subscribe', payload: queueRequest },
        { id: '', type: 'subscribe', payload: queueRequest },
        { id: 'invalid', type: 'subscribe', payload: [] },
        { id: 'invalid', type: 'subscribe', payload: { query: 12 } },
        { id: 'invalid', type: 'subscribe', payload: { query: ' ' } },
        { id: 'invalid', type: 'subscribe', payload: { ...queueRequest, variables: [] } },
        { id: 'invalid', type: 'subscribe', payload: { ...queueRequest, operationName: 12 } },
        { type: 'complete' },
        { id: '', type: 'complete' },
        { id: 12, type: 'complete' },
      ])('rejects malformed subscription or completion frames without replaying a fixture: %j', async (frame) => {
        const client = await openGraphqlSocket();
        const closed = new Promise<number>((resolve) => client.socket.once('close', resolve));
        client.socket.send(JSON.stringify(frame));
        expect(await closed).toBe(4400);
        expect(backend?.stats()).toMatchObject({ hits: 0, misses: 1 });
      });

      it('rejects subscribe before connection initialization', async () => {
        const client = await openGraphqlSocket(false);
        const closed = new Promise<number>((resolve) => client.socket.once('close', resolve));
        client.socket.send(JSON.stringify({ id: 'uninitialized', type: 'subscribe', payload: queueRequest }));
        expect(await closed).toBe(4401);
        expect(client.received).toEqual([]);
        expect(backend?.stats().hits).toBe(0);
      });

      it('rejects duplicate active subscription IDs without replaying another snapshot', async () => {
        await recordSnapshots();
        const client = await openGraphqlSocket();
        const frame = { id: 'active', type: 'subscribe', payload: queueRequest };
        expect(await client.exchange(frame)).toEqual([{ id: 'active', type: 'next', payload: queueResponse }]);
        const closed = new Promise<number>((resolve) => client.socket.once('close', resolve));
        client.socket.send(JSON.stringify(frame));
        expect(await closed).toBe(4409);
        expect(backend?.stats().hits).toBe(1);
      });
    });

    it('does not crash on a malformed frame and keeps serving HTTP afterward', async () => {
      const socket = new WebSocket(`${backendOrigin.replace('http://', 'ws://')}/graphql`, 'graphql-transport-ws');
      await new Promise<void>((resolve, reject) => {
        socket.on('open', () => resolve());
        socket.on('error', reject);
      });
      socket.on('error', () => {
        // Expected: the malformed frame below is itself the protocol error
        // under test, not a test failure.
      });
      socket.send(JSON.stringify({ type: 'connection_init' }));
      await new Promise((resolve) => setTimeout(resolve, 100));

      // FIN=1, RSV1=1 (reserved bit set, no extension negotiated), opcode=text,
      // unmasked len=2, payload "{}" — `ws` rejects this as a protocol error.
      const rawSocket = (socket as unknown as { _socket: Socket })._socket;
      rawSocket.write(Buffer.from([0xc1, 0x02, 0x7b, 0x7d]));
      await new Promise((resolve) => setTimeout(resolve, 100));

      const health = await fetch(`${backendOrigin}/health`);
      expect(health.status).toBe(200);
      socket.close();
    });

    it('destroys a websocket upgrade on any other path', async () => {
      const socket = new WebSocket(`${backendOrigin.replace('http://', 'ws://')}/realtime`, 'graphql-transport-ws');
      await expect(
        new Promise<void>((resolve, reject) => {
          socket.on('open', () => reject(new Error('the upgrade should not have been accepted')));
          socket.on('error', () => resolve());
          socket.on('close', () => resolve());
        }),
      ).resolves.toBeUndefined();
    });
  });

  // A viewport batch's id list is assembled from whatever rows had mounted when
  // the batch flushed, so replay (which is instant) asks for subsets the
  // recording never sent. These are the composed answers that fix it — see
  // BATCHED_OPERATIONS in scripts/lib/screenshot-fixtures.ts.
  describe('batched replay', () => {
    const CLIMB_STATS_QUERY =
      'query ClimbStatsForClimbs($boardName: String!, $climbUuids: [ID!]!) {\n' +
      '  climbStatsForClimbs(boardName: $boardName, climbUuids: $climbUuids) {\n' +
      '    climbUuid\n    angle\n  }\n}';

    type StatsRow = { climbUuid: string; angle: number };
    const statsRow = (climbUuid: string, angle: number): StatsRow => ({ climbUuid, angle });

    const recordBatch = async (boardName: string, climbUuids: string[], rows: StatsRow[]): Promise<void> => {
      upstream.nextGraphqlResponse = { status: 200, body: { data: { climbStatsForClimbs: rows } } };
      await postGraphql({
        operationName: 'ClimbStatsForClimbs',
        query: CLIMB_STATS_QUERY,
        variables: { boardName, climbUuids },
      });
    };

    const replayBatch = (boardName: string, climbUuids: string[]): Promise<Response> =>
      postGraphql({
        operationName: 'ClimbStatsForClimbs',
        query: CLIMB_STATS_QUERY,
        variables: { boardName, climbUuids },
      });

    const rowsOf = async (response: Response): Promise<StatsRow[]> =>
      ((await response.json()) as { data: { climbStatsForClimbs: StatsRow[] } }).data.climbStatsForClimbs;

    beforeEach(async () => {
      await start({ mode: 'record', fresh: true });
      // One climb yields a row PER ANGLE, so an id maps to many items.
      await recordBatch(
        'kilter',
        ['climb-a', 'climb-b'],
        [statsRow('climb-a', 0), statsRow('climb-a', 20), statsRow('climb-b', 40)],
      );
      // Recorded, and the backend genuinely had nothing for it. That is a fact,
      // not a gap: it must compose to an empty list, never a miss.
      await recordBatch('kilter', ['climb-c'], []);
      // Same climb, other board. Its rows must never answer a kilter request.
      await recordBatch('tension', ['climb-a'], [statsRow('climb-a', 10)]);
      await stop();
      await start({ mode: 'replay' });
    });

    it('composes an unrecorded id subset, in request order, and logs it as a hit', async () => {
      const response = await replayBatch('kilter', ['climb-b', 'climb-a']);
      expect(response.status).toBe(200);
      // Request order, and every angle row for each id.
      expect(await rowsOf(response)).toEqual([
        statsRow('climb-b', 40),
        statsRow('climb-a', 0),
        statsRow('climb-a', 20),
      ]);
      expect(hasLine('HIT graphql ClimbStatsForClimbs')).toBe(true);
      expect(hasLine('composed=2')).toBe(true);
      expect(backend?.stats().hits).toBeGreaterThan(0);
    });

    it('treats an id recorded with no rows as recorded, contributing nothing rather than missing', async () => {
      // climb-c was asked for and the backend had nothing for it. Composed
      // alongside an id that does have rows, it must simply contribute none —
      // if it counted as unrecorded, that climb would miss forever however
      // often the set is re-recorded.
      const response = await replayBatch('kilter', ['climb-a', 'climb-c']);
      expect(await rowsOf(response)).toEqual([statsRow('climb-a', 0), statsRow('climb-a', 20)]);
      expect(hasLine('composed=2')).toBe(true);
    });

    it('never composes across the non-id variables: a kilter recording cannot answer a tension request', async () => {
      // climb-b exists in the recorded set, but only under boardName kilter, so
      // it stays uncovered here — and tension's own climb-a still answers.
      expect(await rowsOf(await replayBatch('tension', ['climb-a', 'climb-b']))).toEqual([statsRow('climb-a', 10)]);
      expect(hasLine('uncovered=1 ids=climb-b')).toBe(true);

      // The same id under tension answers with TENSION's row, never kilter's.
      expect(await rowsOf(await replayBatch('tension', ['climb-a']))).toEqual([statsRow('climb-a', 10)]);
    });

    it('tolerates an id no recorded batch covers, answering with the rest', async () => {
      // climb-z is a row the recording never mounted — draw distance, or a
      // shuffled pool. Answering with no rows for it is a shape the real server
      // produces too, and the list renders its own counts for that row.
      const response = await replayBatch('kilter', ['climb-a', 'climb-z']);
      expect(response.status).toBe(200);
      expect(await rowsOf(response)).toEqual([statsRow('climb-a', 0), statsRow('climb-a', 20)]);
      expect(hasLine('HIT graphql ClimbStatsForClimbs')).toBe(true);
      expect(hasLine('composed=1 uncovered=1 ids=climb-z')).toBe(true);
      // Worth saying, never worth failing on.
      expect(findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' })).toEqual([]);
      const [note] = findScreenshotBackendNotes(logLines.join('\n'));
      expect(note).toContain('ClimbStatsForClimbs answered 1 batch(es) with 1 uncovered id(s)');
    });

    it('answers an empty list when NOT ONE requested id was recorded under a recorded scope', async () => {
      // Which chunk an uncovered id lands in is flush timing, so a chunk made
      // only of them must answer like any other batch (Android run 37258958437).
      await replayBatch('kilter', ['climb-a']);
      const hitsBefore = backend?.stats().hits ?? 0;
      const response = await replayBatch('kilter', ['climb-y', 'climb-z']);
      expect(response.status).toBe(200);
      expect(await rowsOf(response)).toEqual([]);
      expect(hasLine('composed=0 uncovered=2 ids=climb-y,climb-z')).toBe(true);
      // Answered, but with no recorded id behind it: not a hit.
      expect(backend?.stats().hits).toBe(hitsBefore);
      // Tolerated because another batch of the operation WAS covered.
      expect(findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' })).toEqual([]);
      const [note] = findScreenshotBackendNotes(logLines.join('\n'));
      expect(note).toContain('1 of them with no recorded id at all');
    });

    it('fails the capture when no batch of the operation was covered at all', async () => {
      await replayBatch('kilter', ['climb-y', 'climb-z']);
      const problems = findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' });
      expect(problems.some((problem) => problem.includes('ClimbStatsForClimbs was asked for 1 batch(es)'))).toBe(true);
    });

    it('still misses a scope nothing was recorded under', async () => {
      // No moonboard batch was ever recorded: that is a board the recording
      // never reached, not draw distance, so nothing is composed for it.
      const response = await replayBatch('moonboard', ['climb-a']);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] });
      expect(hasLine('MISS graphql ClimbStatsForClimbs')).toBe(true);
      expect(hasLine('reason=no-fixture')).toBe(true);
      const [problem] = findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' });
      expect(problem).toContain('no recorded response for ClimbStatsForClimbs');
      expect(problem).toContain('"boardName":"moonboard"');
      expect(problem).toContain(RE_RECORD_COMMAND);
    });

    it('composes a response list of bare ids, for an operation whose items are the ids themselves', async () => {
      const favoritesQuery =
        'query Favorites($boardName: String!, $climbUuids: [String!]!, $angle: Int!) {\n' +
        '  favorites(boardName: $boardName, climbUuids: $climbUuids, angle: $angle)\n}';
      const favorites = (climbUuids: string[]): Promise<Response> =>
        postGraphql({
          operationName: 'Favorites',
          query: favoritesQuery,
          variables: { boardName: 'kilter', climbUuids, angle: 40 },
        });
      await stop();
      await start({ mode: 'record' });
      upstream.nextGraphqlResponse = { status: 200, body: { data: { favorites: ['climb-a'] } } };
      await favorites(['climb-a', 'climb-b']);
      upstream.nextGraphqlResponse = { status: 200, body: { data: { favorites: ['climb-d'] } } };
      await favorites(['climb-c', 'climb-d']);
      await stop();
      await start({ mode: 'replay' });

      const response = await favorites(['climb-d', 'climb-b', 'climb-a']);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { favorites: ['climb-d', 'climb-a'] } });
      expect(hasLine('HIT graphql Favorites')).toBe(true);
      expect(hasLine('composed=3')).toBe(true);
    });

    it('counts a composed hit as a graphql hit for the problem scanner', async () => {
      await replayBatch('kilter', ['climb-a']);
      // A composed answer is the only graphql traffic here, so the "app never
      // reached the replay backend" check must be satisfied by it alone.
      expect(findScreenshotBackendProblems(logLines.join('\n'), { mode: 'replay' })).toEqual([]);
    });
  });

  // An operation the recorded set holds nothing for may carry a declared
  // answer — see REPLAY_DEFAULT_RESPONSES in scripts/lib/screenshot-fixtures.ts.
  describe('replay defaults', () => {
    const ADMIN_FLAG_QUERY = 'query ProfileAdminFlag {\n  profile {\n    id\n    isAdmin\n  }\n}';
    const adminFlag = (): Promise<Response> =>
      postGraphql({ operationName: 'ProfileAdminFlag', query: ADMIN_FLAG_QUERY, variables: {} });

    const recordSomethingElse = async (): Promise<void> => {
      upstream.nextGraphqlResponse = { status: 200, body: { data: { me: { id: 'user-1' } } } };
      await postGraphql({ operationName: 'Me', query: 'query Me { me { id } }', variables: {} });
    };

    it('answers an operation with no fixture at all from its declared default, and says so', async () => {
      await start({ mode: 'record', fresh: true });
      await recordSomethingElse();
      await stop();
      await start({ mode: 'replay' });

      const response = await adminFlag();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(REPLAY_DEFAULT_RESPONSES.ProfileAdminFlag.response);
      expect(hasLine('DEFAULT graphql ProfileAdminFlag')).toBe(true);
      expect(findScreenshotBackendNotes(logLines.join('\n'))).toEqual([
        'ProfileAdminFlag has no recorded fixture; answered 1 request(s) with its replay default.',
      ]);
    });

    it('replays the recorded answer once the operation has a fixture', async () => {
      await start({ mode: 'record', fresh: true });
      upstream.nextGraphqlResponse = {
        status: 200,
        body: { data: { profile: { id: 'user-1', isAdmin: true } } },
      };
      await adminFlag();
      await stop();
      await start({ mode: 'replay' });

      expect(await (await adminFlag()).json()).toEqual({ data: { profile: { id: 'user-1', isAdmin: true } } });
      expect(hasLine('DEFAULT graphql')).toBe(false);
    });

    it('misses an operation with no fixture and no declared default', async () => {
      await start({ mode: 'record', fresh: true });
      await recordSomethingElse();
      await stop();
      await start({ mode: 'replay' });

      const response = await postGraphql({
        operationName: 'GetProfile',
        query: 'query GetProfile { profile { id } }',
        variables: {},
      });
      expect(await response.json()).toMatchObject({ errors: [{ extensions: { code: 'SCREENSHOT_FIXTURE_MISS' } }] });
      expect(hasLine('MISS graphql GetProfile')).toBe(true);
    });
  });

  describe('startup guards', () => {
    /** One recorded fixture set (auth + one query + one asset) to then corrupt. */
    const recordOnce = async (): Promise<void> => {
      await start({ mode: 'record', fresh: true });
      await fetch(`${backendOrigin}/auth/native/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: ACCOUNT_EMAIL, password: 'hunter2' }),
      });
      await postGraphql({ operationName: 'SyncTicks', query: SYNC_TICKS_QUERY, variables: { cursor: null } });
      await fetch(`${backendOrigin}/static/avatars/marco.jpg?v=3&size=128`);
      await stop();
    };

    /** The error `listen` rejected with, or null when it resolved instead. */
    const listenFailure = async (): Promise<Error | null> => {
      backend = createScreenshotBackend({
        mode: 'replay',
        fixturesDir,
        upstreamUrl: null,
        frozenNow: FROZEN_NOW,
        log: (line) => logLines.push(line),
      });
      return backend.listen(0).then(
        () => null,
        (listenError: unknown) => listenError as Error,
      );
    };

    it('refuses to start when a recorded graphql fixture is truncated, and names the file', async () => {
      await recordOnce();
      const fixtureFile = readScreenshotFixtureManifest(fixturesDir)?.graphql[0].file ?? '';
      const fixturePath = join(fixturesDir, fixtureFile);
      writeFileSync(fixturePath, readFileSync(fixturePath, 'utf8').slice(0, 40), 'utf8');

      const failure = await listenFailure();
      // Catching this at request time instead would cost the whole capture:
      // the run is long, unattended, and the PNGs come out looking plausible.
      expect(failure, 'listen resolved on a truncated fixture').not.toBeNull();
      expect(failure?.message).toContain(fixtureFile);
      expect(failure?.message).toContain('record one again');
    });

    it('refuses to start when a recorded asset no longer matches its byte count', async () => {
      await recordOnce();
      const staticFile = readScreenshotFixtureManifest(fixturesDir)?.static[0].file ?? '';
      writeFileSync(join(fixturesDir, staticFile), Buffer.concat([AVATAR_BYTES, Buffer.from('truncated-or-grown')]));

      const failure = await listenFailure();
      expect(failure, 'listen resolved on an asset with the wrong byte count').not.toBeNull();
      expect(failure?.message).toContain(staticFile);
      expect(failure?.message).toContain('bytes');
    });

    it('refuses to replay a fixture set that does not exist', async () => {
      expect(() =>
        createScreenshotBackend({
          mode: 'replay',
          fixturesDir,
          upstreamUrl: null,
          frozenNow: FROZEN_NOW,
          log: () => {},
        }),
      ).toThrow(/no manifest.json/);
    });

    it('refuses a corrupt manifest and names the field', async () => {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(
        join(fixturesDir, 'manifest.json'),
        JSON.stringify({
          formatVersion: 1,
          recordedAt: '',
          frozenNow: 'x',
          upstream: 'x',
          accountEmail: '',
          flow: '',
          graphql: [],
          static: [],
        }),
      );
      expect(() =>
        createScreenshotBackend({
          mode: 'replay',
          fixturesDir,
          upstreamUrl: null,
          frozenNow: FROZEN_NOW,
          log: () => {},
        }),
      ).toThrow(/recordedAt/);
    });

    it('refuses an upstream in replay mode', () => {
      expect(() =>
        createScreenshotBackend({
          mode: 'replay',
          fixturesDir,
          upstreamUrl: 'https://ws.boardsesh.com',
          frozenNow: FROZEN_NOW,
          log: () => {},
        }),
      ).toThrow(/replay mode makes no outbound requests/);
    });
  });
});

describe('isFixtureFileWithinDirectory', () => {
  it('accepts a fixture file that resolves under the fixtures directory', () => {
    expect(isFixtureFileWithinDirectory('/tmp/screenshot-fixtures', 'graphql/SyncTicks/abcdef0123456789.json')).toBe(
      true,
    );
    expect(isFixtureFileWithinDirectory('/tmp/screenshot-fixtures', 'static/deadbeefdeadbeef.jpg')).toBe(true);
  });

  it('rejects a doctored entry.file that would resolve outside the fixtures directory', () => {
    // `validateScreenshotFixtureManifest` already refuses to load a manifest
    // whose `file` looks like this — this is the belt to that validator's
    // braces, exercised directly since a manifest shaped like this can never
    // reach a running replay server to trigger it end to end.
    expect(isFixtureFileWithinDirectory('/tmp/screenshot-fixtures', '../../etc/passwd')).toBe(false);
    expect(isFixtureFileWithinDirectory('/tmp/screenshot-fixtures', '/etc/passwd')).toBe(false);
    expect(isFixtureFileWithinDirectory('/tmp/screenshot-fixtures', 'graphql/../../escape.json')).toBe(false);
  });
});
