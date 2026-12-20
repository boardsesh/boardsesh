export type ReplicaGuard = {
  current_user: string;
  standby: boolean;
  readonly: string;
  snapshot_at: Date;
  replay_at: Date | null;
};

export type ReplicaTransaction = {
  unsafe(query: string, parameters?: unknown[]): PromiseLike<Record<string, unknown>[]>;
  savepoint<Result>(action: (transaction: ReplicaTransaction) => Promise<Result>): Promise<Result>;
};

export function withReplica<Result>(
  action: (transaction: ReplicaTransaction, guard: ReplicaGuard) => Promise<Result>,
): Promise<Result>;
