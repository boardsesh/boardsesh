import type { R2LifecycleRule } from './config';

export const USER_EXPORT_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-user-data-exports-14d',
  enabled: true,
  conditions: { prefix: 'user-data-exports/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 14 * 24 * 60 * 60 } },
};

/**
 * Every publish stores one Hermes source map per platform (44 MB for iOS on
 * 2026-10-10), previews included, so without a rule the bucket only grows.
 * xprem keeps each map and its index under `sourcemaps/{appId}/`, with no
 * branch in the key, so the rule cannot spare production maps.
 *
 * The clock runs from the day a map was uploaded, not from the error. So this
 * is a trade: an update still running 35 days after it was published (the last
 * OTA of an old binary) gets raw stack traces for any error xprem has not
 * already symbolicated. Errors grouped before then keep their trace, which is
 * stored in ClickHouse. Lengthen the window if that tail matters more than the
 * storage; nothing expires until 35 days after source maps are switched on.
 */
export const OTA_SOURCEMAP_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-ota-sourcemaps-35d',
  enabled: true,
  conditions: { prefix: 'sourcemaps/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 35 * 24 * 60 * 60 } },
};

/** Only routine backups expire. rehearsal/ and cutover/ stay until explicit retirement. */
export const OTA_BACKUP_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-ota-scheduled-backups-14d',
  enabled: true,
  conditions: { prefix: 'scheduled/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 14 * 24 * 60 * 60 } },
};

export const STORE_CREATIVES_CANDIDATE_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-store-creatives-candidates-30d',
  enabled: true,
  conditions: { prefix: 'candidates/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 30 * 24 * 60 * 60 } },
};

export const VIDEO_PREVIEW_LIFECYCLE_RULE: R2LifecycleRule = {
  id: 'boardsesh-video-previews-30d',
  enabled: true,
  conditions: { prefix: 'previews/' },
  deleteObjectsTransition: { condition: { type: 'Age', maxAge: 30 * 24 * 60 * 60 } },
};
