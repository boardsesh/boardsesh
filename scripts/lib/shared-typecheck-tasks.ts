import { checkTypeScript } from './typescript-tasks';

/**
 * Typecheck tasks for shared packages that compile on their own: no codegen
 * and no build output from another package. Each checks the package's
 * tsconfig with --noEmit, and the root `typecheck` aggregate depends on every one.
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
    { command: checkTypeScript(`shared/${packageName}`) },
  ]),
) as Record<SelfContainedTypecheckTask, { command: string }>;
