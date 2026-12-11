/** Local proof resources: register ownership immediately, including during setup. */
export async function withOwnedProfileProofResources(
  body: (own: (cleanup: () => Promise<void>) => void) => Promise<void>,
): Promise<void> {
  const cleanups: (() => Promise<void>)[] = [];
  const failures: unknown[] = [];
  try {
    await body((cleanup) => cleanups.push(cleanup));
  } catch (failure) {
    failures.push(failure);
  } finally {
    // Close dependents before providers; a failed close never skips another.
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (failure) {
        failures.push(failure);
      }
    }
  }
  const unique = [...new Set(failures)];
  if (unique.length === 1) {
    throw unique[0];
  }
  if (unique.length > 1) {
    throw new AggregateError(unique, 'Owned Profile loopback setup, assertion and cleanup failures.');
  }
}
