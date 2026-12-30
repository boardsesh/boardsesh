import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { refreshCrewRings } from '../../lib/climb-videos/video-lists';
import { onWatchesSent, videoWatches } from '../../lib/video-watches/video-watches';

/** The player is still leaving when Home is back, and hands over its last look while it does. */
const PLAYER_GONE_MS = 500;

/**
 * Clears the ring of somebody whose videos were just watched. The looks go to the server up to ten seconds late, so
 * back on Home they go at once, and the rings are asked for again when the server has them. Returns what to
 * call when a ring opens the player.
 */
export function useRingsAfterWatching(): () => void {
  const client = useQueryClient();
  const isFocused = useIsFocused();
  const wasOpened = useRef(false);

  useEffect(() => onWatchesSent(() => void refreshCrewRings(client)), [client]);

  useEffect(() => {
    if (!isFocused || !wasOpened.current) {
      return;
    }
    const timer = setTimeout(() => {
      wasOpened.current = false;
      videoWatches.flush();
    }, PLAYER_GONE_MS);
    return () => clearTimeout(timer);
  }, [isFocused]);

  return useCallback(() => {
    wasOpened.current = true;
  }, []);
}
