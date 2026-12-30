/**
 * Gym picks: mirrors the GraphQL types in schema/gym-picks.ts. See
 * docs/product/gym-picks.md. `board` and `playlist` are the regular
 * `UserBoard` and `Playlist` objects; their shapes live with those types.
 */

/** Where picks are drawn: CLIMBS keeps them for climbers new to the gym, HOME shows them to everyone. */
export type GymPicksSurface = 'CLIMBS' | 'HOME';

export type GymPickInput = {
  boardUuid: string;
  playlistUuid: string;
};

export type SetGymPicksInput = {
  gymUuid: string;
  picks: GymPickInput[];
};

export type GymPickOptionsInput = {
  gymUuid: string;
  boardUuid: string;
  search?: string | null;
  cursor?: string | null;
};

/** How much of one list lights on one board. */
export type GymPickFit = {
  fitCount: number;
  /** The one angle the fitting climbs share; null when mixed or none fit. */
  angle: number | null;
};
