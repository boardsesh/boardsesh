import { sql } from 'drizzle-orm';
import { logger } from '../../utils/logger';
import type { PartnerDatabase } from './tables';

/** Long enough that preflights never reach Postgres, short enough that a suspended app stops quickly. */
const ORIGIN_CACHE_TTL_MS = 60_000;

/**
 * The most (app, origin) pairs one snapshot holds. An app has at most 10
 * redirect URIs, so this is 2,000 apps with every URI on its own origin; a
 * pair is one short origin string, so a full snapshot is a few megabytes at
 * most. Apps with a climber connected come first, then the oldest, so a flood
 * of new apps cannot push out the ones people use. An origin left out is not
 * refused: it is looked up on its own (`ON_DEMAND_*`).
 */
export const PARTNER_ORIGIN_SNAPSHOT_LIMIT = 20_000;

/** How long a looked-up answer, yes or no, is kept. */
const ON_DEMAND_TTL_MS = 60_000;
/** The most answers kept; past it they are all dropped and looked up again. */
const ON_DEMAND_CACHE_LIMIT = 10_000;
/** The most lookups running at once; past it an origin reads as unregistered, so CORS fails closed. */
const ON_DEMAND_CONCURRENCY = 8;

interface RegisteredOriginSnapshot {
  originsByClient: Map<string, Set<string>>;
  allOrigins: Set<string>;
  /** False when the limit cut the snapshot short, so a miss is looked up instead of trusted. */
  complete: boolean;
}

/** The registered, live browser origins partner CORS may answer. */
export interface PartnerRegisteredOrigins {
  isRegisteredOrigin(origin: string): Promise<boolean>;
  clientOwnsOrigin(clientId: string, origin: string): Promise<boolean>;
  /** Drop the cache after a client edit; other instances catch up within the TTL. */
  invalidate(): void;
}

/** The scheme and authority of an `https:` redirect, as the browser's `Origin` header writes it, or null. */
function httpsOrigin(prefix: string): string | null {
  if (!URL.canParse(prefix)) {
    return null;
  }
  const parsed = new URL(prefix);
  return parsed.protocol === 'https:' ? parsed.origin : null;
}

/*
 * Every query here reads only live developer-registered apps: not `disabled`,
 * not suspended on the policy row, and never an assistant known by a client
 * metadata document (`cimd`), which calls the token endpoint from its own
 * servers and which anyone can create by publishing a document.
 * `partner_https_redirect_origins` (the `partner_redirect_origin_index`
 * migration) gives each app's https origins, lower case and without port 443,
 * so Postgres hands back origins, never whole URIs, and its GIN index answers a
 * lookup for one origin. Both paths compare the origin as `httpsOrigin` writes
 * it, so the snapshot and a lookup always agree. Raw SQL: unnest and the
 * function have no Drizzle builder form.
 */
const LIVE_REGISTERED_APP = sql`client.disabled is not true
  and client.client_discovery_id is null
  and not exists (
    select 1 from oauth_app_policy as policy
    where policy.client_id = client.client_id and policy.suspended_at is not null
  )`;

async function readRegisteredOrigins(database: PartnerDatabase, limit: number): Promise<RegisteredOriginSnapshot> {
  const rows = await database.execute<{ client_id: string; origin: string }>(sql`
    select client.client_id, origins.origin
    from oauth_client as client
    cross join lateral unnest(public.partner_https_redirect_origins(client.redirect_uris)) as origins(origin)
    where ${LIVE_REGISTERED_APP}
    order by exists (
        select 1 from oauth_connections as connection
        where connection.client_id = client.client_id
          and connection.connected_at is not null
          and connection.revoked_at is null
      ) desc,
      client.created_at, client.client_id, origins.origin
    limit ${limit + 1}
  `);
  const complete = rows.length <= limit;
  if (!complete) {
    logger.error('Partner OAuth registered origins exceed the cache limit; the rest are looked up one at a time', {
      limit,
    });
  }
  const originsByClient = new Map<string, Set<string>>();
  const allOrigins = new Set<string>();
  for (const row of rows.slice(0, limit)) {
    const origin = httpsOrigin(row.origin);
    if (!origin) {
      continue;
    }
    const clientOrigins = originsByClient.get(row.client_id) ?? new Set<string>();
    clientOrigins.add(origin);
    originsByClient.set(row.client_id, clientOrigins);
    allOrigins.add(origin);
  }
  return { originsByClient, allOrigins, complete };
}

/** One indexed lookup: whether any live app (or the one named) registered `origin`. */
async function lookUpOrigin(database: PartnerDatabase, origin: string, clientId: string | null): Promise<boolean> {
  const rows = await database.execute<{ found: number }>(sql`
    select 1 as found
    from oauth_client as client
    where public.partner_https_redirect_origins(client.redirect_uris) @> array[${origin}]::text[]
      and ${clientId === null ? sql`true` : sql`client.client_id = ${clientId}`}
      and ${LIVE_REGISTERED_APP}
    limit 1
  `);
  return rows.length > 0;
}

export interface PartnerOriginDirectoryOptions {
  /** Tests set a small one to see the cut. */
  snapshotLimit?: number;
}

/**
 * A cached snapshot with one refresh at a time, so anonymous preflights cannot
 * queue on the pool. A failed refresh keeps the last snapshot until it ages out,
 * then treats every origin as unregistered, so CORS fails closed. When the
 * snapshot is cut short, an origin it lacks is looked up once (cached, yes or
 * no, for a minute; at most eight lookups at once).
 */
export function createPartnerOriginDirectory(
  database: PartnerDatabase,
  { snapshotLimit = PARTNER_ORIGIN_SNAPSHOT_LIMIT }: PartnerOriginDirectoryOptions = {},
): PartnerRegisteredOrigins {
  const emptySnapshot: RegisteredOriginSnapshot = { originsByClient: new Map(), allOrigins: new Set(), complete: true };
  let snapshot: RegisteredOriginSnapshot = emptySnapshot;
  let loadedAt = 0;
  let refreshing: Promise<void> | null = null;
  let cacheEpoch = 0;
  const lookedUp = new Map<string, { found: boolean; expiresAt: number }>();
  let lookupsRunning = 0;

  function refresh(): Promise<void> {
    refreshing ??= (async () => {
      const refreshEpoch = cacheEpoch;
      try {
        const fresh = await readRegisteredOrigins(database, snapshotLimit);
        if (refreshEpoch === cacheEpoch) {
          snapshot = fresh;
          loadedAt = Date.now();
        }
      } catch (error) {
        logger.error('Partner OAuth could not read registered origins', {
          errorName: error instanceof Error ? error.name : 'unknown',
        });
        if (Date.now() - loadedAt > ORIGIN_CACHE_TTL_MS * 5) {
          snapshot = emptySnapshot;
        }
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function currentSnapshot(): Promise<RegisteredOriginSnapshot> {
    if (loadedAt === 0) {
      await refresh();
    } else if (Date.now() - loadedAt > ORIGIN_CACHE_TTL_MS) {
      void refresh();
    }
    return snapshot;
  }

  /** The answer for an origin the cut snapshot lacks: cached, or one bounded lookup. */
  async function lookUp(origin: string, clientId: string | null): Promise<boolean> {
    const key = `${clientId ?? ''}\n${origin}`;
    const cached = lookedUp.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.found;
    }
    if (lookupsRunning >= ON_DEMAND_CONCURRENCY) {
      return false;
    }
    lookupsRunning += 1;
    try {
      const found = await lookUpOrigin(database, origin, clientId);
      if (lookedUp.size >= ON_DEMAND_CACHE_LIMIT) {
        lookedUp.clear();
      }
      lookedUp.set(key, { found, expiresAt: Date.now() + ON_DEMAND_TTL_MS });
      return found;
    } catch (error) {
      logger.error('Partner OAuth could not look up a registered origin', {
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      return false;
    } finally {
      lookupsRunning -= 1;
    }
  }

  return {
    async isRegisteredOrigin(rawOrigin) {
      const origin = httpsOrigin(rawOrigin);
      if (origin === null) {
        return false;
      }
      const current = await currentSnapshot();
      if (current.allOrigins.has(origin)) {
        return true;
      }
      return current.complete ? false : lookUp(origin, null);
    },
    async clientOwnsOrigin(clientId, rawOrigin) {
      const origin = httpsOrigin(rawOrigin);
      if (origin === null) {
        return false;
      }
      const current = await currentSnapshot();
      if (current.originsByClient.get(clientId)?.has(origin)) {
        return true;
      }
      return current.complete ? false : lookUp(origin, clientId);
    },
    invalidate() {
      cacheEpoch += 1;
      loadedAt = 0;
      lookedUp.clear();
    },
  };
}
