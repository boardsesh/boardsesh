import { getPreference, setPreference } from '../preference-store';
import { serializeSprayWallLedCacheWrite } from './spray-wall-led-cache';

/** A published render miss applies to both the wall viewer and route lighting.
 * Keep its account-scoped fence beyond query eviction and offline restarts. */
const denialGenerations = new Map<string, number>();
const knownDenials = new Set<string>();
export const sprayLedRouteDenialKey = (userId: string, wallUuid: string) =>
  `sprayWallLedRouteDenied:${encodeURIComponent(userId)}:${encodeURIComponent(wallUuid)}`;

export const sprayLedRouteDenialGeneration = (key: string) => denialGenerations.get(key) ?? 0;
export const forgetSprayLedRouteDenial = (key: string) => knownDenials.delete(key);

export async function readSprayLedRouteDenial(wallUuid: string, key: string): Promise<boolean> {
  try {
    return await serializeSprayWallLedCacheWrite(wallUuid, async () => {
      const stored = await getPreference<unknown>(key, { strictParsing: true });
      if (stored !== null) {
        knownDenials.add(key);
      }
      // Retry a failed write before a restart can lose this process's evidence.
      if (stored === null && knownDenials.has(key)) {
        await setPreference(key, true);
      }
      return knownDenials.has(key);
    });
  } catch {
    // An unreadable access record cannot authorize offline fallback.
    return true;
  }
}

export function persistSprayLedRouteDenial(wallUuid: string, key: string): Promise<void> {
  denialGenerations.set(key, sprayLedRouteDenialGeneration(key) + 1);
  knownDenials.add(key);
  return serializeSprayWallLedCacheWrite(wallUuid, () => setPreference(key, true));
}
