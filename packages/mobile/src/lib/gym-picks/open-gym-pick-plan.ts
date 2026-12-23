// What a tap on a gym pick does, decided from the board the climber is on and
// the pick's board. Pure, so every case is a row in the tests.
//
// - `same`: the pick's board is already bound. Open the list.
// - `switched`: another board is bound. Bind the pick's board, say
//   "Switched to {board}", then open the list.
// - `bound`: no board yet. Bind the pick's board, then open the list. Nothing
//   was switched, so no toast.

export type GymPickBind = 'same' | 'switched' | 'bound';

export type GymPickOpenPlan = {
  bind: GymPickBind;
  /** Whether the pick's board has to be bound before the list opens. */
  needsBind: boolean;
  /** Whether to say "Switched to {board}" once the bind lands. */
  announceSwitch: boolean;
};

export function gymPickOpenPlan(activeBoardUuid: string | null | undefined, pickBoardUuid: string): GymPickOpenPlan {
  if (activeBoardUuid != null && activeBoardUuid === pickBoardUuid) {
    return { bind: 'same', needsBind: false, announceSwitch: false };
  }
  if (activeBoardUuid != null) {
    return { bind: 'switched', needsBind: true, announceSwitch: true };
  }
  return { bind: 'bound', needsBind: true, announceSwitch: false };
}

/**
 * How the list opens from a screen in `stack`. Inside the board picker's modal
 * stack or the gym map's, `dismissTo` closes it and lands on the list in Discover;
 * a push from there would stack a second sheet (open-sign-in.ts has the long
 * version). Everywhere else it is a plain push.
 */
export function gymPickNavigation(stack: 'root' | 'boards' | 'gym-map'): 'push' | 'dismissTo' {
  return stack === 'root' ? 'push' : 'dismissTo';
}
