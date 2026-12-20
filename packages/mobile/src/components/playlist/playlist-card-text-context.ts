import { createContext } from 'react';
import type { PlaylistCardMetrics } from './playlist-card-layout';

/**
 * What a `PlaylistShelf` tells its cards: how many title lines it made room for,
 * and the type sizes it measured them with, so a card lays out the way the shelf
 * guessed it would. Null outside a shelf.
 */
export type PlaylistShelfText = {
  titleLines: number;
  metrics: PlaylistCardMetrics;
};

export const PlaylistShelfTextContext = createContext<PlaylistShelfText | null>(null);
