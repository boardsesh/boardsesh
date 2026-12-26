import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Each owner is a SHA-256 account key. Only opaque movie and manifest names
 * cross the provider boundary. Paths are file URIs under directory(owner).
 * Rejects with a fixed code, never a provider exception or a path.
 */
export interface AttemptStorage {
  /** Optional iOS-only local review, available with the model in the native build. */
  reserveEnding?(): string;
  cancelEnding?(token: string): void;
  /** Empty results need manual review. An interrupted scanner can retry the same clip. */
  reviewEnding?(
    token: string,
    owner: string,
    id: string,
  ): Promise<{ anchorMs?: number; rank?: number; unavailable?: 1 }>;
  directory(owner: string): Promise<string>;
  checksum(owner: string, sourceUri: string): Promise<string>;
  /** Explicit picker or iCloud consent only. False means picker dismissed. */
  connect(owner: string): Promise<boolean>;
  disconnect(owner: string): Promise<void>;
  list(owner: string): Promise<string[]>;
  /** Idempotent for immutable files. Reusing a name with different contents fails. */
  put(owner: string, name: string, sourceUri: string): Promise<void>;
  /** Requires a new destination. Verify the content before committing it. */
  get(owner: string, name: string, destinationUri: string): Promise<void>;
  remove(owner: string, name: string): Promise<void>;
}

export const attemptStorage = requireOptionalNativeModule<AttemptStorage>('BoardseshAttemptStorage');
