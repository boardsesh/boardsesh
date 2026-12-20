import { AsyncLocalStorage } from 'node:async_hooks';

type Assignment = 'unassigned' | 'assigned' | 'unknown';
type InspectAssignment = () => Assignment;

const readScope = new AsyncLocalStorage<ReadObservation>();

/** A snapshot, never an estimate of time spent executing SQL. */
export class ReadObservation {
  private readonly pending = new Set<InspectAssignment>();
  private attempts = 0;

  constructor(private readonly beforeAttempt: () => void) {}

  run<Result>(work: () => Promise<Result>): Promise<Result> {
    return readScope.run(this, work);
  }

  async observe<Result>(build: () => PromiseLike<Result>): Promise<Result> {
    this.beforeAttempt();
    const query = build();
    this.attempts++;
    // postgres.js 3.4.9 sets Query.state in Connection.execute. A null state
    // can include connecting. A non-null state can include a pipeline wait.
    // Don't expose the state object (it includes the server cancellation key).
    const inspect = (): Assignment => {
      if (!('state' in query) || query.state === undefined) {
        return 'unknown';
      }
      return query.state === null ? 'unassigned' : 'assigned';
    };
    this.pending.add(inspect);
    try {
      return await query;
    } finally {
      this.pending.delete(inspect);
    }
  }

  snapshot() {
    const counts = { attempts: this.attempts, unassigned: 0, assigned: 0, unknown: 0 };
    for (const inspect of this.pending) {
      counts[inspect()]++;
    }
    return counts;
  }
}

/** The ordinary path retains the driver's lazy thenable unchanged. */
export function observeReadAttempt<Result>(build: () => PromiseLike<Result>): PromiseLike<Result> {
  const scope = readScope.getStore();
  return scope ? scope.observe(build) : build();
}
