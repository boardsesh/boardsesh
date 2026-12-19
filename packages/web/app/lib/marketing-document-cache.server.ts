import { AsyncLocalStorage } from 'node:async_hooks';
import { ServerResponse, type IncomingMessage } from 'node:http';
import { canPurgeEdgeCache, purgeEdgeTags } from './cloudflare-tag-purge.server';
import { isCacheableMarketingRequest, marketingRoute, type DirectoryGroup } from './marketing-page-cache';

type Route = NonNullable<ReturnType<typeof marketingRoute>>;
type Document = { route: Route; generation: number; ready: boolean; approved: boolean };
type TagState = { generation: number; pending: number; resume: number };
const key = Symbol.for('boardsesh.marketing-document-cache');
type Context = {
  run: (request: IncomingMessage, serve: () => unknown) => unknown;
  storage: AsyncLocalStorage<Document>;
  tags: Map<string, TagState>;
};
const shared = ServerResponse as typeof ServerResponse & { [key]?: Context };

function available(tag: string) {
  const state = shared[key]?.tags.get(tag);
  return !state || (state.pending === 0 && Date.now() >= state.resume);
}

// Inspect the original request before Next consumes router headers and rewrites
// localized paths. Only tiny route metadata crosses asynchronous boundaries.
export function installMarketingDocumentContext() {
  const storage = new AsyncLocalStorage<Document>();
  shared[key] ??= {
    storage,
    tags: new Map(),
    run(request, serve) {
      const pathname = request.url ?? '';
      const route = marketingRoute(pathname);
      if (!route || !available(route.tag) || !process.env.MARKETING_REVALIDATE_SECRET?.trim()) {
        return serve();
      }
      const headers = new Headers();
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headers.append(request.rawHeaders[index], request.rawHeaders[index + 1]);
      }
      if (!isCacheableMarketingRequest({ pathname, headers, method: request.method ?? '', search: '' })) {
        return serve();
      }
      const state = {
        route,
        ready: false,
        generation: this.tags.get(route.tag)?.generation ?? 0,
        approved: !route.group,
      };
      // Never stall the page on Cloudflare. A still-pending probe at the
      // first write simply leaves that response private.
      void canPurgeEdgeCache().then(
        (ready) => {
          state.ready = ready;
        },
        () => {},
      );
      Object.defineProperty(request, key, { value: state, configurable: true });
      return storage.run(state, serve);
    },
  };
}

export function isMarketingDirectoryCandidate(): boolean {
  return !!shared[key]?.storage.getStore()?.route.group;
}

export function approveMarketingDirectory(path: string) {
  const state = shared[key]?.storage.getStore();
  if (state?.route.group && state.route.path === path) {
    state.approved = true;
  }
}

export function approvedMarketingRoute(request: IncomingMessage) {
  const state = (request as IncomingMessage & { [key]?: Document })[key];
  if (!state?.ready || !state.approved) {
    return;
  }
  const { route } = state;
  if (request.url !== route.pathname && request.url !== route.path) {
    return;
  }
  if (available(route.tag) && state.generation === (shared[key]?.tags.get(route.tag)?.generation ?? 0)) {
    return route;
  }
}

export function directoryTag(group: DirectoryGroup) {
  return `marketing-directory-${group}`;
}

// Only pause affected documents. An in-flight old render cannot refill after a purge.
export async function purgeMarketingRoutes(routes: Route[], group?: DirectoryGroup) {
  installMarketingDocumentContext();
  const states = routes.map(({ tag }) => {
    const state = shared[key]?.tags.get(tag) ?? { generation: 0, pending: 0, resume: 0 };
    state.generation++;
    state.pending++;
    shared[key]?.tags.set(tag, state);
    return state;
  });
  try {
    const tags = group ? [directoryTag(group)] : routes.map((route) => route.tag);
    if (group === 'boards') {
      tags.push(directoryTag('gyms'));
    }
    return await purgeEdgeTags(tags);
  } finally {
    for (const state of states) {
      state.pending--;
      state.resume = Date.now() + 15_000;
    }
  }
}
