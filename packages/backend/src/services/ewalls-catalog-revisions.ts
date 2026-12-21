import {
  normalizeEwallsTimestamp,
  type EwallsVisibilityWithdrawal,
  type PreparedQuantumCatalog,
} from './ewalls-catalog-mapping';
import type { EwallsCatalogState } from './ewalls-catalog-state';

export class QuantumRouteGeometryDriftError extends Error {
  readonly code = 'QUANTUM_ROUTE_GEOMETRY_DRIFT';

  constructor(readonly climbUuid: string) {
    super(
      `Quantum source route ${climbUuid} changed its layout, controller UUID, or canonical holds; ` +
        'catalog mutation was refused. Publish a new route identity for changed geometry.',
    );
    this.name = 'QuantumRouteGeometryDriftError';
  }
}

export type StoredEwallsRouteVersion = {
  uuid: string;
  frames: string | null;
  isListed: boolean | null;
  publicVersion: string | null;
  legacyWithdrawal: string | null;
};

/** Resolve source revisions across all model feeds for one physical family.
 * A route edit must never change the holds underneath existing sends or make
 * the board light a different route from the one shown on the phone. */
export function resolveEwallsRevisions({
  catalog,
  prior,
  siblings,
  bootstrap,
  withdrawals,
  observedAt,
  storedRoutes,
}: {
  catalog: PreparedQuantumCatalog;
  prior: EwallsCatalogState | null;
  siblings: readonly EwallsCatalogState[];
  bootstrap: boolean;
  withdrawals: readonly EwallsVisibilityWithdrawal[];
  observedAt: string;
  storedRoutes: ReadonlyMap<string, StoredEwallsRouteVersion>;
}) {
  const withdrawalRecords = { ...prior?.visibilityWithdrawals };
  const withdrawalFences = new Map<string, string>();
  function advanceFence(routeId: string, timestamp: string) {
    const previous = withdrawalFences.get(routeId);
    if (previous === undefined || timestamp > previous) {
      withdrawalFences.set(routeId, timestamp);
      return true;
    }
    return false;
  }
  for (const scope of [prior, ...siblings]) {
    for (const [routeId, withdrawnAt] of Object.entries(scope?.visibilityWithdrawals ?? {})) {
      advanceFence(routeId, withdrawnAt);
    }
  }
  for (const [routeId, stored] of storedRoutes) {
    if (stored.legacyWithdrawal && advanceFence(routeId, stored.legacyWithdrawal)) {
      withdrawalRecords[routeId] = stored.legacyWithdrawal;
    }
  }

  const priorRouteIds = new Set(prior?.routeIds ?? []);
  const routeIds = new Set(bootstrap ? [] : priorRouteIds);
  const visibilityWithdrawals = new Set<string>();
  function withdraw(routeId: string, timestamp: string) {
    advanceFence(routeId, timestamp);
    withdrawalRecords[routeId] = withdrawalFences.get(routeId)!;
    visibilityWithdrawals.add(routeId);
    routeIds.delete(routeId);
  }
  for (const { routeId, updatedAt } of withdrawals) {
    const stored = storedRoutes.get(routeId);
    const latestPublicVersion = stored?.publicVersion;
    if (updatedAt && latestPublicVersion && updatedAt < latestPublicVersion) {
      if (stored?.isListed && priorRouteIds.has(routeId)) {
        routeIds.add(routeId);
      }
      continue;
    }
    withdraw(
      routeId,
      updatedAt ?? (latestPublicVersion && latestPublicVersion > observedAt ? latestPublicVersion : observedAt),
    );
  }

  const excluded = new Set<string>();
  let geometryWithdrawals = 0;
  for (const climb of catalog.climbs) {
    const routeId = climb.controllerRouteUuid;
    const stored = storedRoutes.get(routeId);
    const revision = normalizeEwallsTimestamp(climb.sourceMetadata.updatedAt);
    const withdrawnAt = withdrawalFences.get(routeId);
    const predatesWithdrawal = withdrawnAt !== undefined && (revision === null || revision <= withdrawnAt);
    const latestPublicVersion = stored?.publicVersion;
    const olderThanPublic = latestPublicVersion != null && (revision === null || revision < latestPublicVersion);
    const sameAlreadyPublic = stored?.isListed && latestPublicVersion != null && revision === latestPublicVersion;
    if (stored && stored.uuid !== climb.uuid) {
      throw new QuantumRouteGeometryDriftError(climb.uuid);
    }
    if (stored && stored.frames !== climb.frames) {
      // Only a strictly newer, dated revision proves an upstream edit. Keep
      // refusing undated edits even after a previous withdrawal and restore.
      if (!stored.frames || !climb.frames || !revision || !latestPublicVersion) {
        throw new QuantumRouteGeometryDriftError(climb.uuid);
      }
      excluded.add(climb.uuid);
      if (predatesWithdrawal || revision < latestPublicVersion) {
        // An older hold set cannot prove that the current route fits an
        // additional model. Keep only a membership already established.
        if (stored.isListed && priorRouteIds.has(routeId)) {
          routeIds.add(routeId);
        }
      } else if (revision > latestPublicVersion) {
        withdraw(routeId, revision);
        geometryWithdrawals += 1;
      } else {
        throw new QuantumRouteGeometryDriftError(climb.uuid);
      }
      continue;
    }
    if (predatesWithdrawal || olderThanPublic || sameAlreadyPublic) {
      // A model feed can attest membership without replacing newer public
      // content. Pre-withdrawal rows cannot establish new membership.
      excluded.add(climb.uuid);
      if (stored?.isListed && (priorRouteIds.has(routeId) || (!predatesWithdrawal && revision !== null))) {
        routeIds.add(routeId);
      }
    } else {
      routeIds.add(routeId);
    }
  }
  return {
    catalog: excludeRevisions(catalog, excluded),
    routeIds,
    visibilityWithdrawals,
    withdrawalRecords,
    geometryWithdrawals,
  };
}

function excludeRevisions(catalog: PreparedQuantumCatalog, excluded: ReadonlySet<string>): PreparedQuantumCatalog {
  if (excluded.size === 0) {
    return catalog;
  }
  return {
    ...catalog,
    climbs: catalog.climbs.filter((climb) => !excluded.has(climb.uuid)),
    holds: catalog.holds.filter((hold) => !excluded.has(hold.climbUuid)),
    stats: catalog.stats.filter((stat) => !excluded.has(stat.climbUuid)),
    aliases: catalog.aliases.filter((alias) => !excluded.has(alias.canonicalUuid)),
  };
}
