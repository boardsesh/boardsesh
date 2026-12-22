import type { DataEnvelope, PowerSyncOp } from './powersync-client';

type Membership = {
  identity: string;
  put?: PowerSyncOp;
  removal?: PowerSyncOp;
};

/**
 * Reference pulls start at an empty cursor. A row can belong to several
 * buckets (or several subkeys in one bucket). Resolve the final memberships
 * before passing operations to the natural-key projection. In particular a
 * REMOVE in one bucket cannot withdraw another bucket's copy.
 */
export function referenceOperations() {
  const buckets = new Map<string, Map<string, Membership>>();
  const order = new WeakMap<PowerSyncOp, number>();
  let next = 0;

  function observe(batch: DataEnvelope['data']) {
    const members = buckets.get(batch.bucket) ?? new Map<string, Membership>();
    buckets.set(batch.bucket, members);
    for (const op of batch.data) {
      if (op.op !== 'PUT' && op.op !== 'REMOVE') {
        if (op.op === 'CLEAR') {
          // Compaction resets this bucket alone. A leading CLEAR is normal.
          members.clear();
        }
        continue;
      }
      const identity = JSON.stringify([op.object_type, op.object_id]);
      const key = JSON.stringify([identity, op.subkey ?? null]);
      const membership = members.get(key) ?? { identity };
      order.set(op, next++);
      if (op.op === 'PUT') {
        membership.put = op;
        membership.removal = undefined;
      } else {
        membership.removal = op;
      }
      members.set(key, membership);
    }
  }

  function resolved(): PowerSyncOp[] {
    const present = new Set<string>();
    const live: PowerSyncOp[] = [];
    const retired: PowerSyncOp[] = [];
    const withdrawn: Membership[] = [];
    for (const members of buckets.values()) {
      for (const membership of members.values()) {
        if (membership.removal) {
          withdrawn.push(membership);
        } else if (membership.put) {
          present.add(membership.identity);
          live.push(membership.put);
        }
      }
    }
    for (const { identity, put, removal } of withdrawn) {
      if (present.has(identity) || !removal) {
        continue;
      }
      // The last PUT can map the opaque object ID to a gym or wall UUID.
      if (put) {
        retired.push(put);
      }
      retired.push(removal);
    }
    // Upstream object IDs can differ for the same gym or wall UUID. Replay
    // surviving memberships last so no tombstone can erase a live natural key.
    const byArrival = (left: PowerSyncOp, right: PowerSyncOp) => (order.get(left) ?? 0) - (order.get(right) ?? 0);
    return [...retired.sort(byArrival), ...live.sort(byArrival)];
  }

  return { observe, resolved };
}
