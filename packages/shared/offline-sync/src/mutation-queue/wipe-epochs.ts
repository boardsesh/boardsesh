// Sign-out and owner changes invalidate in-flight local writes. A database
// compaction stops catalogue work and drains, but preserves account data.
// Capture the relevant generation once: an async operation can miss both
// edges of a short wipe while it waits for the network or the SQLite writer.
// Removing one board uses the drainer's separate namespace generations.
let globalWipeEpoch = 0;
let accountWipeEpoch = 0;

export function advanceWipeEpoch(reason: 'account' | 'compaction'): void {
  globalWipeEpoch += 1;
  if (reason === 'account') {
    accountWipeEpoch += 1;
  }
}

export function getWipeEpoch(): number {
  return globalWipeEpoch;
}

export function getAccountWipeEpoch(): number {
  return accountWipeEpoch;
}

export function resetWipeEpochsForTests(): void {
  globalWipeEpoch = 0;
  accountWipeEpoch = 0;
}
