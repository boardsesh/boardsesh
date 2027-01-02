import type { IncomingMessage, ServerResponse } from 'node:http';
import { GYM_BEACON_FILE_PATH } from '@boardsesh/gym-beacons';
import { GYM_SNAPSHOT_PATH } from '@boardsesh/gym-finder';
import { handleBoardGeometry, isBoardGeometryPath } from './board-geometry';
import { handleGymBeaconFile } from './gym-beacon-file';
import { handleGymMapSnapshot } from './gym-map-snapshot';

type PublicDataRoute = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

/**
 * Credentialless public JSON that browsers and the app fetch and caches keep,
 * all answered on GET, HEAD and OPTIONS:
 *
 * - the traced board art, for the browser's own WASM renderer. JSON, not
 *   pixels: the shards are too big to bundle, so web fetches the one board
 *   config it is drawing.
 * - the gym map snapshot behind the gym finder (docs/data/gym-map-snapshot.md);
 * - the Bluetooth devices gyms registered (docs/product/gym-beacons.md).
 */
export function publicDataRouteFor(pathname: string): PublicDataRoute | undefined {
  if (isBoardGeometryPath(pathname)) {
    return handleBoardGeometry;
  }
  if (pathname === GYM_BEACON_FILE_PATH) {
    return handleGymBeaconFile;
  }
  return pathname === GYM_SNAPSHOT_PATH ? handleGymMapSnapshot : undefined;
}
