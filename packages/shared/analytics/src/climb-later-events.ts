// Climb later, the list a climber keeps of climbs to come back to (#6002). Mobile only, fired by the one
// function every save button runs through (packages/mobile/src/lib/climb-later/climb-later-session.ts), by
// the shelf on Climbs (packages/mobile/src/hooks/climbs/use-climbs-climb-later.ts) and by the one-time
// introduction (packages/mobile/src/components/climb-later/ClimbLaterIntroPrompt.tsx).
//
// Kept out of SHARED_EVENTS: www has no save button. `source` says which screen earned the save. Nothing
// here names a climb, a board or a climber.

export const CLIMB_LATER_EVENTS = {
  // A climber saved a climb for later or took one off. Once per tap, when it shows, not when it reaches the
  // server. A send that takes a climb off the list is not one of these.
  Toggled: 'Climb Later Toggled',
  // The shelf above the Climbs list started a new showing: once a day at most, when half of it is on screen.
  ShelfShown: 'Climb Later Shelf Shown',
  // A climb on the shelf was opened, or the shelf was hidden for good. Its See all is `Smart Playlist Opened`
  // with `source: 'climbs_shelf'`.
  ShelfTapped: 'Climb Later Shelf Tapped',
  // The one-time "Favorites are now Climb later" sheet is on screen. Once per account and phone.
  IntroShown: 'Climb Later Intro Shown',
  // What came of it. Exactly once for each Shown, unless the app is closed with the sheet still up.
  IntroResolved: 'Climb Later Intro Resolved',
} as const;

export type ClimbLaterEventName = (typeof CLIMB_LATER_EVENTS)[keyof typeof CLIMB_LATER_EVENTS];

/**
 * Where the button was. `player`: the climb player. `climb_menu`: a climb's menu. `video`: the full-screen
 * video. `session`, `logbook`, `feed`: someone's send there. `list`: the Climb later list. `shelf`: the row
 * on Climbs. `home`: the Home section.
 */
export type ClimbLaterSource =
  | 'player'
  | 'climb_menu'
  | 'video'
  | 'session'
  | 'logbook'
  | 'feed'
  | 'list'
  | 'shelf'
  | 'home';

export type ClimbLaterToggledProps = { action: 'added' | 'removed'; source: ClimbLaterSource };

export function climbLaterToggled({ action, source }: ClimbLaterToggledProps): {
  name: typeof CLIMB_LATER_EVENTS.Toggled;
  properties: ClimbLaterToggledProps;
} {
  return { name: CLIMB_LATER_EVENTS.Toggled, properties: { action, source } };
}

/** `climbs`: how many saved climbs fit the board, drawn on the shelf or not. */
export type ClimbLaterShelfShownProps = { climbs: number };

export function climbLaterShelfShown({ climbs }: ClimbLaterShelfShownProps): {
  name: typeof CLIMB_LATER_EVENTS.ShelfShown;
  properties: ClimbLaterShelfShownProps;
} {
  return { name: CLIMB_LATER_EVENTS.ShelfShown, properties: { climbs } };
}

/** `position` is the card's 0-based place as drawn; null for hiding the shelf. */
export type ClimbLaterShelfTappedProps = { target: 'climb'; position: number } | { target: 'hide'; position: null };

export function climbLaterShelfTapped({ target, position }: ClimbLaterShelfTappedProps): {
  name: typeof CLIMB_LATER_EVENTS.ShelfTapped;
  properties: { target: 'climb' | 'hide'; position: number | null };
} {
  return { name: CLIMB_LATER_EVENTS.ShelfTapped, properties: { target, position } };
}

/** `climbs`: the number on the sheet. Null when it gave none, and `favorites` says why. */
export type ClimbLaterIntroShownProps =
  | { favorites: 'counted'; climbs: number }
  | { favorites: 'unknown' | 'none'; climbs: null };

export function climbLaterIntroShown({ favorites, climbs }: ClimbLaterIntroShownProps): {
  name: typeof CLIMB_LATER_EVENTS.IntroShown;
  properties: { favorites: ClimbLaterIntroShownProps['favorites']; climbs: number | null };
} {
  return { name: CLIMB_LATER_EVENTS.IntroShown, properties: { favorites, climbs } };
}

/** `replaced`: something else took the screen, or the climber signed out, before they answered. */
export type ClimbLaterIntroChoice = 'see_list' | 'closed' | 'replaced';

export function climbLaterIntroResolved(choice: ClimbLaterIntroChoice): {
  name: typeof CLIMB_LATER_EVENTS.IntroResolved;
  properties: { choice: ClimbLaterIntroChoice };
} {
  return { name: CLIMB_LATER_EVENTS.IntroResolved, properties: { choice } };
}
