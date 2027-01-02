// The board in Home's top bar (mobile; docs/mobile/screens/02-home.md). One
// event: a tap on it. Kept out of SHARED_EVENTS because www has no Home.
// Never which board or gym: the board's type alone.

export const HOME_BOARD_PILL_EVENTS = {
  // A tap on the board in Home's bar, its button on the iPhone Duo's side rail, or the
  // same pill on the signed-out Home. Props: { action, board_name }. `action` is what the
  // pill offered: `switch` (a board is on), `find` (none yet) or `retry` (the stored board
  // could not be read). `board_name` is the board's type, null without one. Divide
  // `switch` by Home screen views for how often climbers change board from Home.
  Tapped: 'Home Board Pill Tapped',
} as const;

export type HomeBoardPillEventName = (typeof HOME_BOARD_PILL_EVENTS)[keyof typeof HOME_BOARD_PILL_EVENTS];

export const HOME_BOARD_PILL_ACTIONS = ['switch', 'find', 'retry'] as const;
export type HomeBoardPillAction = (typeof HOME_BOARD_PILL_ACTIONS)[number];

export type HomeBoardPillTappedProps = { action: HomeBoardPillAction; board_name: string | null };

export function homeBoardPillTapped(input: { action: HomeBoardPillAction; boardType: string | null }): {
  name: typeof HOME_BOARD_PILL_EVENTS.Tapped;
  properties: HomeBoardPillTappedProps;
} {
  return {
    name: HOME_BOARD_PILL_EVENTS.Tapped,
    properties: { action: input.action, board_name: input.boardType },
  };
}
