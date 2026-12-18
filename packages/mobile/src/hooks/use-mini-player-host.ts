import type { MiniPlayerHost } from '../components/queue-control/mini-player-controls';
import { useCurrentClimbSurface } from './use-current-climb-surface';

/** Which MiniPlayer bar this device draws right now. See `resolveMiniPlayerHost`. */
export function useMiniPlayerHost(): MiniPlayerHost | null {
  return useCurrentClimbSurface().miniPlayerHost;
}
