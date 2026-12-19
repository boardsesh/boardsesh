import 'server-only';
import { getBoardLaunchFlags, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import { getPosthogDistinctId } from '@/app/lib/feature-flags/server-distinct-id';
import { getServerFeatureFlagResolution } from '@/app/lib/feature-flags/server-feature-flag';

/** Each launch flag with the answer at the same position. Takes the list so a test can pass several flags. */
export function pairLaunchFlagValues(
  launchFlags: readonly string[],
  launchFlagValues: readonly boolean[],
): BoardVisibilityFlags {
  const visibilityFlags: Record<string, boolean> = {};
  launchFlags.forEach((launchFlag, flagIndex) => {
    visibilityFlags[launchFlag] = launchFlagValues[flagIndex];
  });
  return visibilityFlags;
}

/** Every board launch flag in the capability table, resolved for the admitted viewer (anonymous visitors included). */
export async function getBoardVisibilityFlags(distinctId?: string | null): Promise<BoardVisibilityFlags> {
  return (await getBoardDirectoryVisibility(distinctId)).flags;
}

/**
 * Anonymous evaluations use one fixed PostHog identity. A timeout, missing
 * flag or other fallback can safely hide a board for the current render, but
 * must not turn that decision into a shared hour-long directory snapshot.
 */
export async function getBoardDirectoryVisibility(distinctId?: string | null) {
  const viewerId = distinctId === undefined ? await getPosthogDistinctId() : distinctId;
  const launchFlags = getBoardLaunchFlags();
  const resolutions = await Promise.all(
    launchFlags.map((launchFlag) =>
      getServerFeatureFlagResolution(launchFlag, { distinctId: viewerId, allowAnonymous: true }),
    ),
  );
  return {
    flags: pairLaunchFlagValues(
      launchFlags,
      resolutions.map(({ enabled }) => enabled),
    ),
    shareable:
      viewerId === null &&
      resolutions.every(
        ({ reason }) => reason === 'posthog-disabled' || reason === 'posthog-enabled' || reason === 'override',
      ),
  };
}
