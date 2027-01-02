import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGymBeaconFile } from '../lib/gym-beacon-file/cache';
import { servePublicJsonFile } from './public-json-file';

/**
 * GET/HEAD/OPTIONS `/gyms/map/beacons-v1.json`: the Bluetooth devices gyms
 * registered, hashed, for phones to match on their own
 * (docs/product/gym-beacons.md). Under `/gyms/map/`, so the gym map's Cloudflare
 * rule caches it too.
 */
export const handleGymBeaconFile = (req: IncomingMessage, res: ServerResponse): Promise<void> =>
  servePublicJsonFile(req, res, {
    name: 'gym-beacon-file',
    logLabel: 'GymBeaconFile',
    unavailable: 'Gym beacons unavailable',
    get: getGymBeaconFile,
  });
