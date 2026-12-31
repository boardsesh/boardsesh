// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { weekList, weekRow } from './board-week-fixture';

const request = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../lib/graphql/hooks/use-home-board', () => {
  const board = { uuid: 'board-1', boardType: 'kilter', sizeId: 10, angle: 40 };
  return { useHomeBoard: () => ({ board, isResolving: false }) };
});
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null, isError: false }) }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));

import { useBoardWeek } from '../board-week/use-board-week';

it('asks for nothing without `asks`, and has what the section asked for', async () => {
  request.mockResolvedValue({
    weekOnBoard: { level: null, trending: weekList([]), new: weekList([weekRow('n1', { isNew: true })]) },
  });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const reader = renderHook(() => useBoardWeek({ asks: false }), { wrapper });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(request).not.toHaveBeenCalled();
  expect(reader.result.current).toBeNull();
  renderHook(() => useBoardWeek(), { wrapper });
  await waitFor(() => expect(reader.result.current?.new.climbs).toHaveLength(1));
  expect(request).toHaveBeenCalledTimes(1);
});
