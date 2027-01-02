import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGymMapSnapshot } from '../lib/gym-map-snapshot/cache';
import { servePublicJsonFile } from './public-json-file';

/**
 * GET/HEAD/OPTIONS `/gyms/map/v1.json`: every pinned, public, listed gym and
 * its listed boards in one cached JSON file for the gym finder. What it holds
 * and what it leaves out: docs/data/gym-map-snapshot.md.
 */
export const handleGymMapSnapshot = (req: IncomingMessage, res: ServerResponse): Promise<void> =>
  servePublicJsonFile(req, res, {
    name: 'gym-map-snapshot',
    logLabel: 'GymMapSnapshot',
    unavailable: 'Gym map unavailable',
    get: getGymMapSnapshot,
  });
