import { randomUUID } from 'expo-crypto';

export function newExposureId(): string | undefined {
  try {
    return randomUUID();
  } catch {
    // A failed identifier must never block a download or synthesize a join.
    return undefined;
  }
}
