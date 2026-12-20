// @vitest-environment node
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parse, visit } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { headers } from 'next/headers';

const { fetchMock, getServerAuthTokenMock } = vi.hoisted(() => ({
  fetchMock: vi.fn<typeof fetch>(),
  getServerAuthTokenMock: vi.fn<() => Promise<string | undefined>>(),
}));

vi.mock('server-only', () => ({}));
const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('../observability/logger', () => ({ webLogger: { warn } }));
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-railway-request-id': 'test-edge-request' })),
}));

vi.mock('react', () => ({
  // React cache is request-scoped in Server Components. Keep the unit under
  // test directly callable so separate invocations can model separate requests.
  cache: <CachedFunction extends (...args: never[]) => unknown>(fn: CachedFunction): CachedFunction => fn,
}));

vi.mock('@/app/lib/auth/server-auth', () => ({
  getServerAuthToken: getServerAuthTokenMock,
}));

vi.mock('@/app/lib/graphql/client', () => ({
  getGraphQLHttpUrl: () => 'http://backend.test/graphql',
}));

vi.stubGlobal('fetch', fetchMock);

import {
  resolveBoardBySlug,
  resolveBoardBySlugAsStranger,
  resolveClimbViewBoard,
  type ClimbViewBoard,
  type ResolvedBoard,
} from '../board-slug-utils';
import { SSR_BACKEND_FETCH_TIMEOUT_MS } from '../ssr-fetch-deadline';

const publicBoard: ResolvedBoard = {
  uuid: '11111111-1111-4111-8111-111111111111',
  slug: 'community-wall',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '1,20',
  name: 'Community Wall',
  description: null,
  locationName: null,
  isPublic: true,
  isUnlisted: false,
  gymIsListed: null,
  isOwned: true,
  ownerId: 'owner-1',
  angle: 40,
  isAngleAdjustable: true,
};

const privateBoard: ResolvedBoard = {
  ...publicBoard,
  uuid: '22222222-2222-4222-8222-222222222222',
  slug: 'home-project-wall',
  name: 'Home Project Wall',
  isPublic: false,
};

function graphQlResponse(board: ClimbViewBoard | null): Response {
  return new Response(JSON.stringify({ data: { boardBySlug: board } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function selectedBoardFields(request: RequestInit | undefined): string[] {
  const { query } = JSON.parse(request?.body as string) as { query: string };
  const fields: string[] = [];
  visit(parse(query), {
    Field(node) {
      if (!node.selectionSet) {
        fields.push(node.name.value);
      }
    },
  });
  return fields.sort();
}

it('releases named-board request headers and responses after their shared deadline', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--conditions=react-server',
      '--require',
      'tsx/cjs',
      '--expose-gc',
      'app/__tests__/fixtures/board-lookup-retention.cjs',
    ],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: { ...process.env, NODE_OPTIONS: '', NODE_ENV: 'production' },
      timeout: 15_000,
    },
  );
  expect(JSON.parse(stdout)).toEqual({ responses: 0, headers: 0 });
}, 20_000);

describe('resolveBoardBySlug', () => {
  beforeEach(() => {
    warn.mockClear();
    fetchMock.mockReset();
    getServerAuthTokenMock.mockReset();
    getServerAuthTokenMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reauthorizes public anonymous lookups without sending an authorization header', async () => {
    fetchMock.mockResolvedValueOnce(graphQlResponse(publicBoard));

    await expect(resolveBoardBySlug(publicBoard.slug)).resolves.toEqual(publicBoard);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, requestInit] = fetchMock.mock.calls[0];
    expect(selectedBoardFields(requestInit)).toEqual(Object.keys(publicBoard).sort());
    expect(new Headers(requestInit?.headers).get('Authorization')).toBeNull();
    // SSR of /b/<slug> names www as the calling client.
    expect(new Headers(requestInit?.headers).get('x-boardsesh-client')).toBe('boardsesh-web/0.1.0 (server)');
    expect(requestInit).toMatchObject({
      method: 'POST',
      cache: 'no-store',
    });
    expect(requestInit).not.toHaveProperty('next');
  });

  it('requests only the fields needed by catalogue and spray climb views', async () => {
    const board: ClimbViewBoard = {
      uuid: publicBoard.uuid,
      slug: publicBoard.slug,
      boardType: 'spray',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      name: 'Community Wall',
      isPublic: false,
      isUnlisted: true,
      gymIsListed: false,
    };
    getServerAuthTokenMock.mockResolvedValueOnce('signed-session-token');
    fetchMock.mockResolvedValueOnce(graphQlResponse(board)).mockResolvedValueOnce(graphQlResponse(null));

    await expect(resolveClimbViewBoard(board.slug, board.uuid)).resolves.toEqual(board);
    await expect(resolveClimbViewBoard(board.slug, undefined)).resolves.toBeNull();

    const [, signedIn] = fetchMock.mock.calls[0];
    const [, anonymous] = fetchMock.mock.calls[1];
    for (const request of [signedIn, anonymous]) {
      expect(selectedBoardFields(request)).toEqual(Object.keys(board).sort());
      expect(request).toMatchObject({ cache: 'no-store', method: 'POST' });
    }
    expect(new Headers(signedIn?.headers).get('Authorization')).toBe('Bearer signed-session-token');
    expect(new Headers(anonymous?.headers).get('Authorization')).toBeNull();
    expect(JSON.parse(signedIn?.body as string).variables).toEqual({ slug: board.slug, wallUuid: board.uuid });
    expect(JSON.parse(anonymous?.body as string).variables).toEqual({ slug: board.slug });
  });

  it('keeps an anonymously masked private lookup as not found', async () => {
    fetchMock.mockResolvedValueOnce(graphQlResponse(null));

    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toBeNull();

    const [, requestInit] = fetchMock.mock.calls[0];
    expect(new Headers(requestInit?.headers).get('Authorization')).toBeNull();
    expect(requestInit).toMatchObject({ cache: 'no-store' });
  });

  it('forwards the session token for private boards and disables shared caching', async () => {
    getServerAuthTokenMock.mockResolvedValueOnce('signed-session-token');
    fetchMock.mockResolvedValueOnce(graphQlResponse(privateBoard));

    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toEqual(privateBoard);

    const [, requestInit] = fetchMock.mock.calls[0];
    expect(new Headers(requestInit?.headers).get('Authorization')).toBe('Bearer signed-session-token');
    expect(new Headers(requestInit?.headers).get('x-boardsesh-client')).toBe('boardsesh-web/0.1.0 (server)');
    expect(requestInit).toMatchObject({ cache: 'no-store' });
    expect(requestInit).not.toHaveProperty('next');
  });

  it('does not let a private authenticated result cross into a later anonymous request', async () => {
    getServerAuthTokenMock.mockResolvedValueOnce('signed-session-token').mockResolvedValueOnce(undefined);
    fetchMock.mockResolvedValueOnce(graphQlResponse(privateBoard)).mockResolvedValueOnce(graphQlResponse(null));

    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toEqual(privateBoard);
    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, authenticatedRequest] = fetchMock.mock.calls[0];
    const [, anonymousRequest] = fetchMock.mock.calls[1];
    expect(authenticatedRequest).toMatchObject({ cache: 'no-store' });
    expect(anonymousRequest).toMatchObject({ cache: 'no-store' });
    expect(new Headers(anonymousRequest?.headers).get('Authorization')).toBeNull();
  });

  // A spray wall's share link carries `?wall=<uuid>`. The backend opens an
  // unlisted wall only when that uuid reaches it as `wallUuid`.
  it('sends the wall capability only when the request carried one', async () => {
    fetchMock.mockResolvedValueOnce(graphQlResponse(publicBoard)).mockResolvedValueOnce(graphQlResponse(publicBoard));

    await resolveBoardBySlug(publicBoard.slug);
    await resolveBoardBySlug(publicBoard.slug, privateBoard.uuid);

    const plainBody = JSON.parse(fetchMock.mock.calls[0][1]?.body as string) as { query: string; variables: object };
    const wallBody = JSON.parse(fetchMock.mock.calls[1][1]?.body as string) as { query: string; variables: object };
    expect(plainBody.variables).toEqual({ slug: publicBoard.slug });
    expect(plainBody.query).not.toContain('wallUuid');
    expect(wallBody.variables).toEqual({ slug: publicBoard.slug, wallUuid: privateBoard.uuid });
    expect(wallBody.query).toContain('boardBySlug(slug: $slug, wallUuid: $wallUuid)');
  });

  it.each([
    { selection: 'full', resolve: resolveBoardBySlug },
    { selection: 'climb view', resolve: resolveClimbViewBoard },
  ])('retries the $selection fields without the capability when the backend predates it', async ({ resolve }) => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ errors: [{ message: 'Unknown argument "wallUuid" on field "Query.boardBySlug".' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(graphQlResponse(publicBoard));

    await expect(resolve(publicBoard.slug, privateBoard.uuid)).resolves.toEqual(publicBoard);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(fetchMock.mock.calls[0][1]?.signal);
    const attemptIds = fetchMock.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('x-boardsesh-board-lookup'),
    );
    expect(attemptIds[0]).toBeTruthy();
    expect(attemptIds[1]).not.toBe(attemptIds[0]);
    expect(getServerAuthTokenMock).toHaveBeenCalledTimes(1);
    expect(selectedBoardFields(fetchMock.mock.calls[1][1])).toEqual(selectedBoardFields(fetchMock.mock.calls[0][1]));
    const retryBody = JSON.parse(fetchMock.mock.calls[1][1]?.body as string) as { variables: object };
    expect(retryBody.variables).toEqual({ slug: publicBoard.slug });
  });

  it('does not restart a timed-out page lookup in a second metadata render', async () => {
    vi.useFakeTimers();
    getServerAuthTokenMock.mockResolvedValue('signed-session-token');
    const incoming = new Headers();
    vi.mocked(headers).mockResolvedValue(incoming);
    try {
      fetchMock
        .mockImplementationOnce(async (_, request) => {
          vi.advanceTimersByTime(SSR_BACKEND_FETCH_TIMEOUT_MS);
          request?.signal?.throwIfAborted();
          return graphQlResponse(publicBoard);
        })
        .mockResolvedValueOnce(graphQlResponse(publicBoard));
      await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toMatchObject({ name: 'TimeoutError' });
      const failure: unknown = fetchMock.mock.calls[0][1]?.signal?.reason;
      await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toBe(failure);
      await expect(resolveClimbViewBoard(publicBoard.slug)).rejects.toBe(failure);
      await expect(resolveBoardBySlugAsStranger(publicBoard.slug)).rejects.toBe(failure);
      expect(getServerAuthTokenMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      vi.mocked(headers).mockResolvedValueOnce(new Headers());
      await expect(resolveBoardBySlug(publicBoard.slug)).resolves.toEqual(publicBoard);
      expect(getServerAuthTokenMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.mocked(headers).mockImplementation(async () => new Headers({ 'x-railway-request-id': 'test-edge-request' }));
    }
  });

  it('does not start a board fetch when session admission consumes the deadline', async () => {
    vi.useFakeTimers();
    getServerAuthTokenMock.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(SSR_BACKEND_FETCH_TIMEOUT_MS);
      return 'signed-session-token';
    });
    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never dispatches a second request once the compatibility lookup has timed out', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(SSR_BACKEND_FETCH_TIMEOUT_MS);
      return Response.json({ errors: [{ message: 'Unknown argument "wallUuid"' }] });
    });
    await expect(resolveBoardBySlug(publicBoard.slug, privateBoard.uuid)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('logs the request and attempt ids without the viewer, board or capability on timeout', async () => {
    getServerAuthTokenMock.mockResolvedValueOnce('private-viewer-credential');
    const failure = new DOMException('expired', 'TimeoutError');
    fetchMock.mockRejectedValueOnce(failure);
    await expect(resolveBoardBySlug(privateBoard.slug, privateBoard.uuid)).rejects.toBe(failure);
    const sent = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(sent.has('x-railway-request-id')).toBe(false);
    expect(warn).toHaveBeenCalledWith('[boardBySlug] web lookup', {
      lookupId: sent.get('x-boardsesh-board-lookup'),
      requestId: 'test-edge-request',
      durationMs: expect.any(Number),
      outcome: 'timeout',
    });
    for (const secret of [privateBoard.slug, privateBoard.uuid, 'private-viewer-credential']) {
      expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
    }
  });

  it.each([
    {},
    { data: null },
    { data: {} },
    ...[false, 0, '', {}, { ...publicBoard, boardType: null }].map((boardBySlug) => ({ data: { boardBySlug } })),
    { data: { boardBySlug: null }, errors: 'failed' },
  ])('rejects an incomplete result instead of caching a false 404 (%j)', async (payload) => {
    fetchMock.mockResolvedValueOnce(Response.json(payload)).mockResolvedValueOnce(Response.json(payload));
    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow(/incomplete/);
    await expect(resolveClimbViewBoard(publicBoard.slug)).rejects.toThrow(/incomplete/);
  });

  it('requires the default angle only for full board lookups', async () => {
    const board = { ...publicBoard, angle: undefined };
    fetchMock.mockResolvedValueOnce(graphQlResponse(board)).mockResolvedValueOnce(graphQlResponse(board));
    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow(/incomplete/);
    await expect(resolveClimbViewBoard(publicBoard.slug)).resolves.toEqual(board);
  });

  it('still throws any other GraphQL error on a lookup that carried the capability', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'read deadline exceeded' }], data: { boardBySlug: null } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(resolveBoardBySlug(publicBoard.slug, privateBoard.uuid)).rejects.toThrow(/GraphQL errors/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Every caller turns `null` into `notFound()`, and Vercel CDN-caches a 404 for
  // the length of the front door's `s-maxage`. A failed read must never look
  // like "no such board".
  it('throws instead of returning null when the backend fetch rejects', async () => {
    fetchMock.mockRejectedValueOnce(new Error('fetch failed'));

    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow('fetch failed');
  });

  it('throws instead of returning null on a non-2xx backend response', async () => {
    fetchMock.mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));

    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow(/HTTP 502/);
  });

  it('throws instead of returning null on a 200 carrying GraphQL errors', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'read deadline exceeded' }], data: { boardBySlug: null } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow(/GraphQL errors/);
  });

  // "Every failure throws" only holds if failures happen. A backend that
  // accepts the socket and never answers is otherwise not a failure at all —
  // it is a `/b/{slug}` render that never finishes.
  it('bounds both the anonymous and the authenticated read with the SSR deadline', async () => {
    vi.useFakeTimers();
    getServerAuthTokenMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce('signed-session-token');
    fetchMock.mockResolvedValueOnce(graphQlResponse(publicBoard)).mockResolvedValueOnce(graphQlResponse(privateBoard));

    await resolveBoardBySlug(publicBoard.slug);
    vi.advanceTimersByTime(SSR_BACKEND_FETCH_TIMEOUT_MS - 1);
    await resolveBoardBySlug(privateBoard.slug);

    const anonymous = fetchMock.mock.calls[0][1]?.signal;
    const authenticated = fetchMock.mock.calls[1][1]?.signal;
    expect(anonymous?.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(anonymous?.reason).toMatchObject({ name: 'TimeoutError' });
    expect(authenticated?.aborted).toBe(false);
    vi.advanceTimersByTime(SSR_BACKEND_FETCH_TIMEOUT_MS - 1);
    expect(authenticated?.reason).toMatchObject({ name: 'TimeoutError' });
  });

  it('throws instead of returning null when the deadline fires', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));

    await expect(resolveBoardBySlug(publicBoard.slug)).rejects.toThrow(/aborted/);
  });

  it('does not let an anonymous miss cross into a later authenticated request', async () => {
    getServerAuthTokenMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce('signed-session-token');
    fetchMock.mockResolvedValueOnce(graphQlResponse(null)).mockResolvedValueOnce(graphQlResponse(privateBoard));

    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toBeNull();
    await expect(resolveBoardBySlug(privateBoard.slug)).resolves.toEqual(privateBoard);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, anonymousRequest] = fetchMock.mock.calls[0];
    const [, authenticatedRequest] = fetchMock.mock.calls[1];
    expect(anonymousRequest).toMatchObject({ cache: 'no-store' });
    expect(new Headers(anonymousRequest?.headers).get('Authorization')).toBeNull();
    expect(authenticatedRequest).toMatchObject({ cache: 'no-store' });
    expect(authenticatedRequest).not.toHaveProperty('next');
    expect(new Headers(authenticatedRequest?.headers).get('Authorization')).toBe('Bearer signed-session-token');
  });
});

// What the board share card is gated on: the board as a stranger holding only
// its slug sees it. A signed-in viewer's token must never reach this read, or a
// follower's page would advertise a card the backend answers 404 for.
describe('resolveBoardBySlugAsStranger', () => {
  beforeEach(() => {
    warn.mockClear();
    fetchMock.mockReset();
    getServerAuthTokenMock.mockReset();
  });

  it("leaves a signed-in viewer's token off the lookup", async () => {
    getServerAuthTokenMock.mockResolvedValue('signed-session-token');
    fetchMock.mockResolvedValueOnce(graphQlResponse(null));

    await expect(resolveBoardBySlugAsStranger(privateBoard.slug)).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, requestInit] = fetchMock.mock.calls[0];
    expect(new Headers(requestInit?.headers).get('Authorization')).toBeNull();
    const body = JSON.parse(requestInit?.body as string) as { variables: object };
    expect(body.variables).toEqual({ slug: privateBoard.slug });
  });

  it("is the page's own anonymous read when there is no viewer", async () => {
    getServerAuthTokenMock.mockResolvedValue(undefined);
    fetchMock.mockResolvedValueOnce(graphQlResponse(publicBoard));

    await expect(resolveBoardBySlugAsStranger(publicBoard.slug)).resolves.toEqual(publicBoard);

    const [, requestInit] = fetchMock.mock.calls[0];
    expect(new Headers(requestInit?.headers).get('Authorization')).toBeNull();
  });
});
