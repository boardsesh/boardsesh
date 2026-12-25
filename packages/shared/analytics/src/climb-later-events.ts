// Climb later, the list a climber keeps of climbs to come back to (#6002). Mobile only, fired by the one
// function every save button runs through (packages/mobile/src/lib/climb-later/climb-later-session.ts).
//
// Kept out of SHARED_EVENTS: www has no save button. `source` says which screen earned the save. Nothing
// here names a climb, a board or a climber.

export const CLIMB_LATER_EVENTS = {
  // A climber saved a climb for later or took one off. Once per tap, when it shows, not when it reaches the
  // server. A send that takes a climb off the list is not one of these.
  Toggled: 'Climb Later Toggled',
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
