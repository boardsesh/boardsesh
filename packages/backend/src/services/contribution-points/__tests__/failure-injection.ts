/**
 * A worker failure injected mid-page for the equivalence tests. A test file
 * mocks `../apply` with `withInjectedFailures`, so every Nth ledger write
 * runs for real and then throws: the page's transaction rolls back after
 * writing, the way a lost connection or a deploy would end it. The harness
 * reruns the worker, as pg-boss's retry would.
 *
 * Standalone on purpose: the mock factory imports it while `../apply` is still
 * being mocked, so it imports nothing at run time (the import below is a type).
 */
import type * as ApplyModule from '../apply';

export const INJECTED_FAILURE = 'contribution points: injected worker failure';

export const failureInjection = { everyNth: 0, calls: 0, failures: 0 };

export function resetFailureInjection(everyNth = 0): void {
  failureInjection.everyNth = everyNth;
  failureInjection.calls = 0;
  failureInjection.failures = 0;
}

export function withInjectedFailures(actual: typeof ApplyModule): typeof ApplyModule {
  const applyLedgerPlan: typeof ApplyModule.applyLedgerPlan = async (...args) => {
    const applied = await actual.applyLedgerPlan(...args);
    failureInjection.calls += 1;
    if (failureInjection.everyNth > 0 && failureInjection.calls % failureInjection.everyNth === 0) {
      failureInjection.failures += 1;
      throw new Error(INJECTED_FAILURE);
    }
    return applied;
  };
  return { ...actual, applyLedgerPlan };
}
