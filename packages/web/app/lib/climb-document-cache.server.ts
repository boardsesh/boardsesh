import { ServerResponse, type IncomingMessage } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  MARKETING_LOCALE_COOKIE,
  MARKETING_ROUTER_HEADERS,
  MARKETING_SESSION_COOKIE_SUBSTRINGS,
} from './marketing-page-cache';
import { climbCachePaused, getClimbCacheGeneration } from './climb-cache-state';
import { getClimbCacheTag, isClimbPurgeConfigured } from './climb-cache-tag';
import type { FrontDoorRelatedContent } from './data/front-door-data.server';

export const CLIMB_EDGE_TTL = 'public, s-maxage=2592000, must-revalidate';
// The previous visibility-only allowance now covers the whole optional decision.
const ADMISSION_BUDGET_MS = 350;
// Don't start a primary read just to cancel it on the next event-loop turn.
const MIN_VISIBILITY_BUDGET_MS = 50;
const key = Symbol.for('boardsesh.climb-document-cache');
type ClimbDocument = { path: string; generation: number; neutralShell?: boolean; tags?: string };
const catalogue =
  /^\/(kilter|tension|moonboard|decoy|touchstone|grasshopper|soill|woods)\/[^/?]+\/[^/?]+\/[^/?]+\/\d+\/view\/[^/?]+$/;

type DocumentContext = {
  run: (request: IncomingMessage, serve: () => unknown) => unknown;
  storage: AsyncLocalStorage<ClimbDocument>;
};
const shared = ServerResponse as typeof ServerResponse & { [key]?: DocumentContext };

export function installClimbDocumentContext() {
  const storage = new AsyncLocalStorage<ClimbDocument>();
  shared[key] ??= {
    storage,
    run(request, serve) {
      const path = request.url;
      if (
        request.method !== 'GET' ||
        !path ||
        !catalogue.test(path) ||
        !isClimbPurgeConfigured() ||
        climbCachePaused() ||
        !isAnonymousDocument(request)
      ) {
        return serve();
      }
      const state = { path, generation: getClimbCacheGeneration() };
      Object.defineProperty(request, key, { value: state, configurable: true });
      return storage.run(state, serve);
    },
  };
}

function currentDocument() {
  return shared[key]?.storage.getStore();
}

/** Both the shell and page opt in independently, in either render order. */
export function markNeutralClimbShell(): boolean {
  const state = currentDocument();
  if (!state || !catalogue.test(state.path)) {
    return false;
  }
  state.neutralShell = true;
  return true;
}

export function publicClimbDependencies(uuid: string, content: FrontDoorRelatedContent): string[] | null {
  const { betaLinks, hostedVideos, similarClimbs } = content;
  // A video can be withdrawn separately, so a page that names hosted videos is never frozen either.
  // Never freeze a degraded section.
  if (
    betaLinks.status !== 'loaded' ||
    betaLinks.items.length ||
    betaLinks.hasMore ||
    hostedVideos?.status !== 'loaded' ||
    hostedVideos.count > 0 ||
    similarClimbs.status !== 'loaded' ||
    similarClimbs.nearby?.status === 'unavailable'
  ) {
    return null;
  }
  const related = [...similarClimbs.items, ...(similarClimbs.nearby?.items ?? [])];
  return [...new Set([uuid, ...related.map((climb) => climb.uuid)])];
}

async function resolveClimbTags(
  board: string,
  uuid: string,
  related: Promise<FrontDoorRelatedContent>,
  deadline: number,
) {
  const ids = publicClimbDependencies(uuid, await related);
  if (!ids || ids.length > 64 || performance.now() >= deadline) {
    return;
  }
  const tags = ids.map(getClimbCacheTag);
  if (tags.some((tag) => !tag)) {
    return;
  }
  const { canPurgeClimbCache } = await import('./climb-purge.server');
  if (!(await canPurgeClimbCache()) || performance.now() >= deadline) {
    return;
  }
  const { arePublicCatalogueClimbs } = await import('./data/public-catalogue-climbs.server');
  const remainingMs = Math.floor(deadline - performance.now());
  if (remainingMs >= MIN_VISIBILITY_BUDGET_MS && (await arePublicCatalogueClimbs(board, ids, remainingMs))) {
    return tags.join(',');
  }
}

export async function prepareClimbDocument(
  path: string,
  board: string,
  uuid: string,
  related: Promise<FrontDoorRelatedContent>,
) {
  const state = currentDocument();
  if (!state || state.path !== path || catalogue.exec(path)?.[1] !== board || !getClimbCacheTag(uuid)) {
    return;
  }
  // A slow recommendations read must still reach Suspense. Only the winner
  // can install tags, even if a late probe succeeds while HTML is streaming.
  const deadline = performance.now() + ADMISSION_BUDGET_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ADMISSION_BUDGET_MS);
    timer.unref?.();
  });
  try {
    const tags = await Promise.race([resolveClimbTags(board, uuid, related, deadline), expired]);
    if (tags && performance.now() < deadline) {
      state.tags = tags;
    }
  } catch {
    // Cache admission is optional. Neither outages nor missing data should
    // convert an otherwise usable page into a cached error or an origin 500.
    return;
  } finally {
    clearTimeout(timer);
  }
}

export function approvedClimbTags(request: IncomingMessage): string | undefined {
  const state = (request as IncomingMessage & { [key]?: ClimbDocument })[key];
  if (!state?.neutralShell || !state.tags || state.path !== request.url || request.method !== 'GET') {
    return;
  }
  if (climbCachePaused() || getClimbCacheGeneration() !== state.generation) {
    return;
  }
  return state.tags;
}

function isAnonymousDocument(request: IncomingMessage): boolean {
  // Next can remove Flight headers before middleware. Check the wire headers.
  const excludedHeaders = ['authorization', ...MARKETING_ROUTER_HEADERS];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    const name = request.rawHeaders[index].toLowerCase();
    if (excludedHeaders.includes(name)) {
      return false;
    }
    if (
      name === 'cookie' &&
      [...MARKETING_SESSION_COOKIE_SUBSTRINGS, MARKETING_LOCALE_COOKIE].some((cookie) =>
        request.rawHeaders[index + 1].includes(cookie),
      )
    ) {
      return false;
    }
  }
  return true;
}
