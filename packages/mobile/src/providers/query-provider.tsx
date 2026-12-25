import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { QueryCache, QueryClient, QueryClientProvider, MutationCache, focusManager } from '@tanstack/react-query';
import { toBoardName } from '@boardsesh/board-config';
import { reportHandledError } from '../lib/error-reporting';
import { startConnectivityStore } from '../lib/connectivity/start-connectivity';
import { shouldRetryQuery } from '../lib/graphql/query-retry';
import { watchBoardImportCompletion } from '../lib/integrations/board-import-completion';
import { watchMoonBoardImportCompletion } from '../lib/moonboard-import/moonboard-import-completion';
import { watchProfileEmailForDeviceTokens } from '../lib/device-token-profile-email';
import { climbProgressCacheScopeFor } from '../lib/climb-progress-cache-owner';
import { bindOfflineUserReadRecovery } from '../lib/graphql/offline-user-read-recovery';
// React Query keys `refetchOnReconnect` / `refetchOnWindowFocus` off a browser's
// `navigator.onLine` and window-focus events, neither of which exists on React
// Native — so without these bridges it treats the app as permanently online and
// focused and neither refetch ever fires. Both `onlineManager` and
// `focusManager` are process-wide singletons, wired once here at module load
// (the canonical Expo offline-support pattern). A single root QueryProvider
// lives for the whole app, so there's nothing to tear down.
//
// `onlineManager` is no longer wired to NetInfo from here. It sits DOWNSTREAM of
// the connectivity store now (issue #4862), which separates the three facts the
// old single `isConnected` boolean conflated — a network being attached, that
// network reaching the internet, and OUR backend answering — and writes the
// resulting one-bit answer into `onlineManager` from one place. That is what
// stops a backend outage reading as "online" and looking like a broken app.
// NetInfo, AppState and the onlineManager bridge are wired inside
// `startConnectivityStore()`.
//
// NetInfo is a native module; the fingerprint runtimeVersion policy gates the
// OTA so a binary running this JS has the matching native module compiled in.
startConnectivityStore();

if (Platform.OS !== 'web') {
  // Mirror onlineManager's setEventListener wiring so focusManager owns the
  // AppState subscription and tears it down on re-wire.
  focusManager.setEventListener((handleFocus) => {
    const subscription = AppState.addEventListener('change', (status) => {
      handleFocus(status === 'active');
    });
    return () => subscription.remove();
  });
}

// What failed, for triage. A key starts with a fixed name, and after it come the variables of the request: an id,
// what somebody typed into a search, where they stand on the map. So the name stays, and of the rest only the
// shape. Two things are still said as they are. The name of a board, because a failure is often one board's and
// nothing else in the report says which: there are a handful, and none is about a person. And a value that is
// missing, because that is what goes wrong when a query runs too early.
function toReportableKey(key: unknown): string {
  try {
    return JSON.stringify(Array.isArray(key) ? [nameOf(key[0]), ...key.slice(1).map(shapeOf)] : shapeOf(key));
  } catch {
    return '<unreadable>';
  }
}

function nameOf(first: unknown): unknown {
  return typeof first === 'string' ? first : shapeOf(first);
}

function shapeOf(part: unknown): unknown {
  if (part === null) {
    return null;
  }
  if (typeof part === 'string') {
    return toBoardName(part) ?? '<string>';
  }
  if (Array.isArray(part)) {
    return '<list>';
  }
  if (typeof part !== 'object') {
    return `<${typeof part}>`;
  }
  // The names in an object are ours, except where one is an id.
  return Object.fromEntries(
    Object.entries(part).map(([name, value]) => [/^[a-z]+$/i.test(name) ? name : '<id>', shapeOf(value)]),
  );
}

// Pure reporters (exported for tests). reportHandledError drops cancellations
// and downgrades offline noise, so these stay signal-rich. The query's hash is
// not in it: React Query makes that of the whole key, values included.
export function reportQueryFailure(error: unknown, queryKey: unknown): void {
  reportHandledError(error, {
    tags: { source: 'react-query', kind: 'query' },
    extra: { queryKey: toReportableKey(queryKey) },
  });
}

export function reportMutationFailure(error: unknown, mutationKey: unknown): void {
  reportHandledError(error, {
    tags: { source: 'react-query', kind: 'mutation' },
    extra: { mutationKey: mutationKey === undefined ? null : toReportableKey(mutationKey) },
  });
}

// Every query/mutation failure flows through the cache onError once retries (see
// defaultOptions.retry) are exhausted — a single chokepoint so API / GraphQL /
// REST errors land in PostHog without instrumenting each call site.
export function createQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => reportQueryFailure(error, query.queryKey),
    }),
    mutationCache: new MutationCache({
      // Signature is (error, variables, onMutateResult, mutation, context); the
      // mutation is the 4th arg — that's all we need.
      onError: (error, _variables, _onMutateResult, mutation) =>
        reportMutationFailure(error, mutation.options.mutationKey),
    }),
    defaultOptions: {
      queries: {
        // `offlineFirst` runs the fetch once regardless of onlineManager status
        // (only retries pause while offline), so a wrong/late NetInfo offline
        // signal can't leave data screens stuck in `fetchStatus: 'paused'`.
        // refetchOnReconnect still fires when connectivity returns.
        networkMode: 'offlineFirst',
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
        // Default: never retry a RATE_LIMITED rejection — retrying only hammers the
        // already-throttled endpoint harder (#3285). Everything else keeps
        // the previous retry-up-to-2-times behavior. Discovery searches opt into
        // bounded delayed retries with a shared server-cooldown gate.
        //
        // The two #4862 additions are the same argument for a dead server. A
        // BackendUnavailableError never reached the network at all (the client
        // short-circuited on known-bad connectivity), so a retry can only
        // produce the identical local rejection two more times — and delay the
        // degraded UI by exactly that long. A request timeout is the backend
        // not answering within 20s, and the connectivity store's own backoff
        // ladder is already asking whether it is back; three 20s hangs per query
        // on top of that is how an outage turns into a frozen app.
        //
        // A GRAPHQL_VALIDATION_FAILED rejection means the backend's schema lacks
        // something this query asks for. The same document fails the same way
        // every time, so retrying only delays the error state (#5370).
        retry: shouldRetryQuery,
      },
      mutations: {
        networkMode: 'offlineFirst',
      },
    },
  });
  climbProgressCacheScopeFor(queryClient);
  // The client lives as long as the app, so the unsubscribes are never needed here.
  watchBoardImportCompletion(queryClient);
  // The MoonBoard import can finish with no screen open; see the module for the once-per-request rule.
  watchMoonBoardImportCompletion(queryClient);
  // Native only (a no-op on web): the signed-in profile's email names its
  // device-token entry, so the next password sign-in can send it (#7656).
  watchProfileEmailForDeviceTokens(queryClient);
  return queryClient;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  useEffect(() => bindOfflineUserReadRecovery(queryClient), [queryClient]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
