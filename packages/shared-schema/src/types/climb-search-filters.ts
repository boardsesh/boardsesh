// The hold and zone shapes a climb search filters by.

// Search filter shape: each hold can carry a partial map of type→mode filters,
// e.g. { STARTING: 'include', FOOT: 'exclude' }. ANY means "hold present in any
// state". A hold with an empty entry should be removed from the filter.
export type HoldFilterType = 'STARTING' | 'HAND' | 'FINISH' | 'FOOT' | 'ANY';
export type HoldFilterMode = 'include' | 'exclude';
export type HoldFilterEntry = Partial<Record<HoldFilterType, HoldFilterMode>>;
export type HoldsFilter = Record<string, HoldFilterEntry>;

/**
 * Bounding box on the board grid (same coordinate space as board_holes.x/y
 * and board_climbs edge columns). Used to filter search results to climbs
 * whose entire bounding box sits inside the zone.
 */
export type ZoneBoxInput = {
  edgeLeft: number;
  edgeRight: number;
  edgeBottom: number;
  edgeTop: number;
};

export type ZoneMatchMode = 'allHolds' | 'anyHold';
