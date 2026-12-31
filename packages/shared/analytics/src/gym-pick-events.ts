// "New here?" gym picks (mobile, epic #8915; docs/product/gym-picks.md). One
// event: a climber opened a list a gym's staff picked. The server holds who
// picked what; this answers only what it cannot: which surface the tap came
// from, whether it bound a board, and how far along the shelf the list sat.
//
// Kept out of SHARED_EVENTS like the logbook import funnel: www has no picks.
// No ids: not the gym, the board, the list or the climber. Every property is a
// closed union or a small 0-based index.

export const GYM_PICK_EVENTS = {
  // A tap on a pick card. Props: { surface, bind, position }. `bind` is what
  // the tap did to the climber's board before the list opened: `same` (already
  // on it), `switched` (from another board) or `bound` (no board before).
  // Sent on the tap; a bind that then fails shows the switch-failed toast.
  Opened: 'Gym Pick Opened',
} as const;

export type GymPickEventName = (typeof GYM_PICK_EVENTS)[keyof typeof GYM_PICK_EVENTS];

/** Where the shelf was: the gym page, the Climbs tab (slice 4), or the gym's section on Home (#9611). */
export const GYM_PICK_SURFACES = ['gym_page', 'climbs', 'home'] as const;
export type GymPickSurface = (typeof GYM_PICK_SURFACES)[number];

export const GYM_PICK_BINDS = ['same', 'switched', 'bound'] as const;
export type GymPickBindProperty = (typeof GYM_PICK_BINDS)[number];

/** Shelf positions past this read as this, so the property stays a small number. */
const MAX_POSITION = 49;

export type GymPickOpenedProps = { surface: GymPickSurface; bind: GymPickBindProperty; position: number };

export function gymPickOpened(input: { surface: GymPickSurface; bind: GymPickBindProperty; position: number }): {
  name: typeof GYM_PICK_EVENTS.Opened;
  properties: GymPickOpenedProps;
} {
  const position = Number.isFinite(input.position) ? Math.trunc(input.position) : 0;
  return {
    name: GYM_PICK_EVENTS.Opened,
    properties: {
      surface: input.surface,
      bind: input.bind,
      position: Math.min(MAX_POSITION, Math.max(0, position)),
    },
  };
}
