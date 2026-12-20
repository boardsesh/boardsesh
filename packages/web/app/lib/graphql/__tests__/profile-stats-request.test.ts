// @vitest-environment node

import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { GET_USER_PROFILE_STATS } from '@boardsesh/graphql/operations/ticks';
import { cachedUserProfileStats, getAnonymousProfileStats } from '../server-cached-client';

const { execute, token, startRender } = vi.hoisted(() => ({
  execute: vi.fn(),
  token: vi.fn(),
  startRender: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/app/lib/auth/server-auth', () => ({ getServerAuthToken: token }));
vi.mock('@/app/lib/auth/credential-admission.server', () => ({
  CredentialAuthorityUnavailable: class extends Error {},
}));
vi.mock('../server-graphql', () => ({ executeAuthenticatedGraphQL: execute }));
vi.mock('../client', () => ({ getGraphQLHttpUrl: vi.fn() }));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  // Vitest runs outside the RSC dispatcher, where cache() is a pass-through.
  cache: <Result>(read: (userId: string) => Result) => {
    const reads = new Map<string, Result>();
    startRender.mockImplementation(() => reads.clear());
    return (userId: string) => {
      if (!reads.has(userId)) {
        reads.set(userId, read(userId));
      }
      return reads.get(userId);
    };
  },
}));

const publicStats = { totalDistinctClimbs: 1, layoutStats: [] };
const ownerStats = { totalDistinctClimbs: 3, layoutStats: [] };

beforeEach(() => {
  startRender();
  token.mockReset().mockResolvedValue(undefined);
  execute.mockReset().mockImplementation(async (_document, _variables, credential) => ({
    userProfileStats: credential ? ownerStats : publicStats,
  }));
});

it('shares the anonymous stats read only for the same profile in the same render', async () => {
  const [preview, page] = await Promise.all([getAnonymousProfileStats('climber'), cachedUserProfileStats('climber')]);
  expect(preview).toBe(publicStats);
  expect(page).toBe(publicStats);
  expect(execute).toHaveBeenCalledExactlyOnceWith(GET_USER_PROFILE_STATS, { userId: 'climber' }, undefined);

  await cachedUserProfileStats('other');
  expect(execute).toHaveBeenCalledTimes(2);
  startRender();
  await getAnonymousProfileStats('climber');
  expect(execute).toHaveBeenCalledTimes(3);
});

it('keeps the viewer credential and owner results out of the public preview', async () => {
  token.mockResolvedValue('owner-token');
  expect(await cachedUserProfileStats('climber')).toBe(ownerStats);
  expect(await getAnonymousProfileStats('climber')).toBe(publicStats);
  expect(execute).toHaveBeenNthCalledWith(1, GET_USER_PROFILE_STATS, { userId: 'climber' }, 'owner-token');
  expect(execute).toHaveBeenNthCalledWith(2, GET_USER_PROFILE_STATS, { userId: 'climber' }, undefined);
});

it('keeps a failed public preview from failing the page', async () => {
  execute.mockRejectedValueOnce(new Error('backend unavailable'));
  await expect(getAnonymousProfileStats('climber')).rejects.toThrow('backend unavailable');
  expect(await cachedUserProfileStats('climber')).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});
