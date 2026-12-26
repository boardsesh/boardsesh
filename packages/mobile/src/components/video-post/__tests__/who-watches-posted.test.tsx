// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrivacyContentAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';

const phone = vi.hoisted(() => ({
  account: undefined as Partial<PrivacySettings> | undefined,
  asked: [] as string[],
  refused: [] as string[],
  answer: async (): Promise<PrivacyContentAudience> => ({ audience: 'public', isExplicit: true, canEdit: true }),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => 'the database' }));
vi.mock('../../../db/use-offline-schema-ready', () => ({ useOfflineSchemaReady: () => true }));
vi.mock('../../../db/queries/refused-logs-local', () => ({
  readRefusedLogsLocal: async (_db: unknown, climbUuid: string) => (climbUuid === 'abc' ? phone.refused : []),
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({}) }));
vi.mock('../../../lib/graphql/content-audience', () => ({
  contentAudience: (type: string, id: string) => {
    phone.asked.push(`${type} ${id}`);
    return phone.answer();
  },
}));
vi.mock('../../../lib/graphql/hooks/use-friends-boards', () => ({ FRIENDS_BOARDS_QUERY_KEY: [] }));
vi.mock('../../../lib/graphql/hooks/index', () => ({
  BOARDS_BY_SERIAL_NUMBERS_QUERY_KEY: [],
  useProfile: () => ({ data: { id: 'me' } }),
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.account }) }));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ refreshAfterOwnPrivacyChange: () => {} }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({ getConnectivitySnapshot: () => ({}) }));

import { forgetVideoAudience } from '../use-video-audience';
import { useWhoWatches } from '../use-who-watches';

const NOT_THERE = async (): Promise<PrivacyContentAudience> => ({
  audience: 'only_me',
  isExplicit: false,
  canEdit: false,
});
const climb = { boardName: 'kilter', uuid: 'abc', name: 'The Slab', angle: 40, isMirror: false };
let client: QueryClient;
const passes = (ms = 10) => act(() => vi.advanceTimersByTimeAsync(ms));
async function look(id: string | null = 'video-1', isHidden = false, logUuid: string | null = 'log-1') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useWhoWatches({ climb, isHidden }, id, logUuid), { wrapper });
  await passes();
  return () => result.current;
}

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(phone, {
    account: { enabled: true, isPrivate: true, privacyRevision: 3 },
    asked: [],
    refused: [],
    answer: async () => ({ audience: 'public', isExplicit: true, canEdit: true }),
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe('who can watch a video that is up', () => {
  it('is what the server says about that video, also on a private account', async () => {
    const who = await look();
    expect([phone.asked, who()]).toEqual([['beta video-1'], 'everyone']);
    await passes(60_000);
    expect(phone.asked).toHaveLength(1);
  });

  it('is not known before it is up, or while nobody answers', async () => {
    expect((await look(null))()).toBe('like-log');
    expect(phone.asked).toEqual([]);
    phone.answer = () => Promise.reject(new TypeError('Network request failed'));
    expect((await look())()).toBe('like-log');
  });

  it('is its climber alone until the log it was posted with is there', async () => {
    phone.answer = NOT_THERE;
    const who = await look();
    expect(who()).toBe('no-log');
    phone.answer = async () => ({ audience: 'followers', isExplicit: true, canEdit: true });
    await passes(10_000);
    await passes();
    expect(who()).toBe('followers');
  });

  it('says so when this phone knows that the server refused the log, until that is sent again', async () => {
    Object.assign(phone, { answer: NOT_THERE, refused: ['log-1'] });
    const who = await look();
    await passes();
    expect(who()).toBe('refused');
    phone.refused = [];
    await passes(10_000);
    await passes();
    expect(who()).toBe('no-log');
  });

  it('goes by the climb for a log whose name the server keeps to itself, and never by another log', async () => {
    Object.assign(phone, { answer: NOT_THERE, refused: ['log-9'] });
    const named = await look();
    await passes();
    expect(named()).toBe('no-log');
    const unnamed = await look('video-1', false, null);
    await passes();
    expect(unnamed()).toBe('refused');
  });

  it('is still its climber alone on a draft, whatever its log', async () => {
    phone.answer = NOT_THERE;
    expect((await look('video-1', true))()).toBe('owner');
  });

  it('is asked again after it went to another log', async () => {
    const who = await look();
    phone.answer = async () => ({ audience: 'only_me', isExplicit: true, canEdit: true });
    act(() => forgetVideoAudience(client, 'video-1'));
    await passes();
    expect(who()).toBe('only-you');
  });
});
