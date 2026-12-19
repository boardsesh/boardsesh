/** One edge tag across case, angle, board configuration and locale variants. */
export function getClimbCacheTag(climbUuid: string): string | null {
  if (!/^(?:[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.test(climbUuid)) {
    return null;
  }
  return `climb-${climbUuid.replaceAll('-', '').toLowerCase()}`;
}

/** A purge token alone is insufficient if the backend cannot request invalidation. */
export function isClimbPurgeConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    !!env.REVALIDATE_SECRET?.trim() &&
    /^[a-f\d]{32}$/i.test(env.CLOUDFLARE_CLIMB_ZONE_ID ?? '') &&
    /^[a-zA-Z0-9._~+/-]+=*$/.test(env.CLOUDFLARE_CLIMB_PURGE_TOKEN ?? '')
  );
}
