/**
 * Typecheck tasks for shared packages that compile on their own: no codegen
 * and no build output from another package. Each runs the package's own
 * `tsc --noEmit`, and the root `typecheck` aggregate depends on every one.
 * A package that needs a prerequisite keeps its own entry in vite.config.ts.
 */
const SELF_CONTAINED_SHARED_PACKAGES = [
  'gym-finder',
  'community-roles',
  'directory-moderation',
  'contribution-points',
  'consent',
  'kiosk',
  'comp-scoring',
  'i18n',
  'email',
  'spray-wall-geometry',
  'video-compare',
  'video-edit',
  'video-links',
  'long-tasks',
  'active-holds',
] as const;

type SelfContainedTypecheckTask = `typecheck:${(typeof SELF_CONTAINED_SHARED_PACKAGES)[number]}`;

export const selfContainedTypecheckTaskNames: SelfContainedTypecheckTask[] = SELF_CONTAINED_SHARED_PACKAGES.map(
  (packageName) => `typecheck:${packageName}` as const,
);

export const selfContainedTypecheckTasks = Object.fromEntries(
  SELF_CONTAINED_SHARED_PACKAGES.map((packageName) => [
    `typecheck:${packageName}`,
    { command: `pnpm --filter @boardsesh/${packageName} run typecheck` },
  ]),
) as Record<SelfContainedTypecheckTask, { command: string }>;
