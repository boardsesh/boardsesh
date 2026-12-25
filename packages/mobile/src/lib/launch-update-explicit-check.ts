// The one question the launch update gate asks the update server itself. Everything else it knows comes from
// expo-updates' own launch-time check. See `launch-update-gate.ts` for when it is asked.

export type ExplicitUpdateCheckDeps = {
  checkForUpdate: () => Promise<{ isAvailable: boolean; isRollBackToEmbedded: boolean }>;
  fetchUpdate: () => Promise<{ isNew: boolean; isRollBackToEmbedded: boolean; manifest?: { id?: string } | null }>;
  isEmbeddedLaunch: boolean;
};

export type ExplicitUpdateCheckResult =
  | { status: 'fetched'; updateId: string | null }
  | { status: 'nothing' }
  | { status: 'failed'; error: unknown };

/**
 * The one explicit check a stale-override launch makes, with the clean headers.
 * Answers from the fetch result rather than waiting for `isUpdatePending` to
 * arrive on the event stream: the promise and the state event are separate
 * deliveries, and reading "idle, nothing pending" between them would release
 * the gate one event too early.
 */
export async function runExplicitUpdateCheck({
  checkForUpdate,
  fetchUpdate,
  isEmbeddedLaunch,
}: ExplicitUpdateCheckDeps): Promise<ExplicitUpdateCheckResult> {
  try {
    const check = await checkForUpdate();
    if (!check.isAvailable && !check.isRollBackToEmbedded) {
      return { status: 'nothing' };
    }
    const fetched = await fetchUpdate();
    if (fetched.isNew) {
      return { status: 'fetched', updateId: fetched.manifest?.id ?? null };
    }
    // A rollback directive only changes anything when a downloaded update is running.
    if (fetched.isRollBackToEmbedded && !isEmbeddedLaunch) {
      return { status: 'fetched', updateId: null };
    }
    return { status: 'nothing' };
  } catch (error) {
    return { status: 'failed', error };
  }
}
