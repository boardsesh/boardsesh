import {
  BACKGROUND_JOB_FAMILIES,
  type BackgroundJobFamily,
  type BackgroundWorkerRole,
} from '@boardsesh/db/background-jobs';
import type { BackgroundJobFamilyModule } from './types';
import { cncComputationFamily } from './cnc-computation';
import { cncGenerationFamily } from './cnc-generation';
import { exportBoardSnapshotsFamily } from './export-board-snapshots';
import { refreshClimbGradesFamily } from './refresh-climb-grades';
import { refreshClimbNeighborsFamily } from './refresh-climb-neighbors';
import { refreshClimbTrendingFamily } from './refresh-climb-trending';
import { refreshHoldFeaturesFamily } from './refresh-hold-features';
import { refreshMoonboardAngleEstimatesFamily } from './refresh-moonboard-angle-estimates';
import { refreshMoonboardWideAngleEstimatesFamily } from './refresh-moonboard-wide-angle-estimates';
import { refreshRecommendationsFamily } from './refresh-recommendations';
import { workerProbeFamily } from './worker-probe';
import { auroraUserSyncFamily } from './aurora-user-sync';
import { kilterUserSyncFamily } from './kilter-user-sync';
import { providerRoutineCycleFamily } from './provider-routine-cycle';
import { auroraSharedSyncFamily } from './aurora-shared-sync';
import { kilterCatalogSyncFamily } from './kilter-catalog-sync';
import { quantumCatalogSyncFamily } from './quantum-catalog-sync';
import { moonBoardLocationsSyncFamily } from './moonboard-locations-sync';
import { climbStatsSelfHealFamily } from './climb-stats-self-heal';
import { userDataExportFamily } from './user-data-export';
import { integrationExportFamily } from './integration-export';
import { stravaRevocationFamily } from './strava-revocation';
import { sprayWallArtFamily } from './spray-wall-art';
import { sprayWallHealthFamily } from './spray-wall-health';
import { communityMonthlyStatsFamily } from './community-monthly-stats';
import { reclaimLogbookSnapshotsFamily } from './reclaim-logbook-snapshots';
import { pruneLogbookChangesFamily } from './prune-logbook-changes';

export { BackgroundJobError, InvalidJobPayloadError } from './types';
export type { BackgroundJobContext, BackgroundJobFamilyModule, BackgroundJobFamilyOptions } from './types';

/** Every family, keyed by name. The `satisfies` fails the build when a name has no module. */
const FAMILY_MODULES = {
  'worker-probe': workerProbeFamily,
  'cnc-computation': cncComputationFamily,
  'cnc-generation': cncGenerationFamily,
  'refresh-recommendations': refreshRecommendationsFamily,
  'refresh-hold-features': refreshHoldFeaturesFamily,
  'refresh-climb-grades': refreshClimbGradesFamily,
  'refresh-climb-neighbors': refreshClimbNeighborsFamily,
  'refresh-climb-trending': refreshClimbTrendingFamily,
  'export-board-snapshots': exportBoardSnapshotsFamily,
  'refresh-moonboard-angle-estimates': refreshMoonboardAngleEstimatesFamily,
  'refresh-moonboard-wide-angle-estimates': refreshMoonboardWideAngleEstimatesFamily,
  'aurora-user-sync': auroraUserSyncFamily,
  'kilter-user-sync': kilterUserSyncFamily,
  'provider-routine-cycle': providerRoutineCycleFamily,
  'aurora-shared-sync': auroraSharedSyncFamily,
  'kilter-catalog-sync': kilterCatalogSyncFamily,
  'quantum-catalog-sync': quantumCatalogSyncFamily,
  'moonboard-locations-sync': moonBoardLocationsSyncFamily,
  'climb-stats-self-heal': climbStatsSelfHealFamily,
  'user-data-export': userDataExportFamily,
  'integration-export': integrationExportFamily,
  'strava-revocation': stravaRevocationFamily,
  'spray-wall-art': sprayWallArtFamily,
  'spray-wall-health': sprayWallHealthFamily,
  'community-monthly-stats': communityMonthlyStatsFamily,
  'reclaim-logbook-snapshots': reclaimLogbookSnapshotsFamily,
  'prune-logbook-changes': pruneLogbookChangesFamily,
} satisfies Record<BackgroundJobFamily, BackgroundJobFamilyModule>;

const registry: ReadonlyMap<string, BackgroundJobFamilyModule> = new Map(
  BACKGROUND_JOB_FAMILIES.map((name): [string, BackgroundJobFamilyModule] => [name, FAMILY_MODULES[name]]),
);

export function findFamily(name: string): BackgroundJobFamilyModule | undefined {
  return registry.get(name);
}

export function requireFamily(name: string): BackgroundJobFamilyModule {
  const family = registry.get(name);
  if (!family) {
    throw new Error('UNKNOWN_FAMILY');
  }
  return family;
}

export function familiesForRole(role: BackgroundWorkerRole): BackgroundJobFamilyModule[] {
  return [...registry.values()].filter((family) => family.roles.includes(role));
}

export function allFamilies(): BackgroundJobFamilyModule[] {
  return [...registry.values()];
}
