import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { ReviewCandidate } from '../../../lib/attempts/match-clips';
import { myBoardsQueryKey } from '../../../lib/graphql/query-keys';
import type { MarkedHolds } from '../../../lib/which-climb/marked-holds';
import { projectOf } from '../../../lib/which-climb/which-climb-list';
import { useWhichClimb, type KnownClimbs } from '../use-which-climb';
import { server } from './fake-server';

/** What the phone worked out: a log of this climb, or that it was lit. */
export const evidence = (log: AscentFeedItem, isLit = false): ReviewCandidate => {
  const project = { ...projectOf({ kind: 'log', key: '', log }), layoutId: 1 };
  return isLit
    ? { project: { ...project, tickUuid: null }, wallAt: 1, tickAt: null }
    : { project, wallAt: null, tickAt: 1 };
};
export const NOTHING_KNOWN: KnownClimbs = { recent: [], isMatching: false };
export const near = (log: AscentFeedItem): KnownClimbs => ({
  ...NOTHING_KNOWN,
  match: { suggested: null, candidates: [], nearest: evidence(log) },
});

type Asked = { known?: KnownClimbs; name?: string; isOffline?: boolean; marked?: MarkedHolds | null };
/** The hook, on a phone with this server. */
export function ask(first: Asked = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 1, retryDelay: 1, networkMode: 'offlineFirst' } },
  });
  if (server.known) {
    client.setQueryData(myBoardsQueryKey(), { boards: server.known });
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(
    ({ known = NOTHING_KNOWN, name = '', isOffline = false, marked }: Asked) =>
      useWhichClimb(known, name, isOffline, marked),
    { wrapper, initialProps: first },
  );
  const keys = () =>
    result.current.items.map((item) => (item.kind === 'offer' ? `offer:${projectOf(item).climbUuid}` : item.key));
  return { result, rerender, keys };
}
