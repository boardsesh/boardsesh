// Links to a gym's page from the app's own screens (mobile, #9570). `Gym Page
// Viewed` says how often the page opens but not from where; this says which
// surface's link did it.
//
// Kept out of SHARED_EVENTS like the gym picks: www has no such link.
// No ids: not the gym, the board or the climber. The surface is a closed union.

export const GYM_LINK_EVENTS = {
  // A tap on a surface's "this is your gym" link, sent on the tap. Props: { surface }.
  Tapped: 'Gym Link Tapped',
} as const;

export type GymLinkEventName = (typeof GYM_LINK_EVENTS)[keyof typeof GYM_LINK_EVENTS];

/** `climbs_place_row`: the board and gym line at the top of the Climbs list. */
export const GYM_LINK_SURFACES = ['climbs_place_row'] as const;
export type GymLinkSurface = (typeof GYM_LINK_SURFACES)[number];

export type GymLinkTappedProps = { surface: GymLinkSurface };

export function gymLinkTapped(surface: GymLinkSurface): {
  name: typeof GYM_LINK_EVENTS.Tapped;
  properties: GymLinkTappedProps;
} {
  return { name: GYM_LINK_EVENTS.Tapped, properties: { surface } };
}
