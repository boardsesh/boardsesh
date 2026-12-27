// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LookedAt } from '../../../lib/share-video/look-at-video';

const phone = vi.hoisted(() => ({
  viewerId: 'alex' as string | null,
  isOffline: false,
  isLoading: false,
  ticks: vi.fn(),
  feed: vi.fn(),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/use-offline-schema-ready', () => ({ useOfflineSchemaReady: () => true }));
vi.mock('../../../db/queries/video-ticks-local', () => ({ readVideoTicksLocal: phone.ticks }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 7 }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => phone.viewerId }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => true }));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => {
    throw new Error('Nothing here has to ask for a name');
  },
}));
vi.mock('../../../lib/graphql/hooks/use-you-data', () => ({ useUserAscentsFeed: phone.feed }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../providers/logbook-delete-provider', () => ({ usePendingLogbookDeletes: () => new Set() }));

import { useSharedMatch } from '../use-shared-match';

const HOUR = 60 * 60_000;
const FILMED = Date.UTC(2026, 11, 24, 17);
const looked = (filmedMs: number | null) => ({
  video: { uri: 'file:///clip.mov', seconds: 24, width: 1080, height: 1920 } as LookedAt['video'],
  filmedMs,
});
const tick = (uuid: string, hoursAfter: number, status = 'send') => ({
  uuid,
  climbUuid: `climb-${uuid}`,
  climbName: `The ${uuid}`,
  boardType: 'kilter',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  status,
  sessionId: null,
  climbedAt: new Date(FILMED + hoursAfter * HOUR).toISOString(),
});
const match = (filmedMs: number | null = FILMED) => {
  const client = new QueryClient();
  const video = looked(filmedMs);
  return renderHook(() => useSharedMatch('one', video, 42), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

beforeEach(() => {
  Object.assign(phone, { viewerId: 'alex', isOffline: false });
  phone.ticks.mockReset().mockResolvedValue([tick('project', -5, 'attempt'), tick('old', -200)]);
  phone.feed.mockReset().mockReturnValue({ isLoading: false });
});
afterEach(cleanup);

describe('the climb of a video that another app shared', () => {
  it('is worked out on the phone, from the closest log of that day', async () => {
    const { result } = match();
    await waitFor(() => expect(result.current.match?.nearest?.project.climbName).toBe('The project'));
    expect(result.current.logs.get('project')?.status).toBe('attempt');
  });

  it('never sends when it was filmed', async () => {
    const { result } = match();
    await waitFor(() => expect(result.current.isMatching).toBe(false));
    expect(phone.feed.mock.calls.length).toBeGreaterThan(0);
    // The same question for every video: their newest logs.
    for (const asked of phone.feed.mock.calls) {
      expect(asked).toEqual(['alex', { statusMode: 'both' }, expect.objectContaining({ withSessions: true })]);
    }
  });

  it('works without a signal', async () => {
    phone.isOffline = true;
    const { result } = match();
    await waitFor(() => expect(result.current.match?.nearest?.project.climbName).toBe('The project'));
  });

  it('offers nothing until the whole logbook was read', async () => {
    phone.feed.mockReturnValue({ isLoading: true });
    const { result } = match();
    await waitFor(() => expect(phone.ticks).toHaveBeenCalled());
    expect([result.current.isMatching, result.current.match]).toEqual([true, undefined]);
  });

  it('has no closest log when the file does not say when it was filmed', async () => {
    const { result } = match(null);
    await waitFor(() => expect(result.current.isMatching).toBe(false));
    expect(result.current.match?.nearest ?? null).toBeNull();
  });

  it('reads nobody’s logbook while nobody is signed in', () => {
    phone.viewerId = null;
    const { result } = match();
    expect([result.current.isMatching, result.current.match]).toEqual([false, undefined]);
    expect(phone.ticks).not.toHaveBeenCalled();
  });
});
