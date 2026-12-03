// Whether this launch showed the first-board picker's "Where do you climb?"
// block, in either entry (the launch gate's first-board mode or Climbs' "Find my
// board"). Read by prompts that should not stack on a newcomer's first board
// pick, such as the MoonBoard import invite. Process memory only: a new launch
// starts clean.

let shownThisLaunch = false;

/** Called by the board picker when it shows the block. */
export function noteFirstBoardPickerShown(): void {
  shownThisLaunch = true;
}

export function wasFirstBoardPickerShownThisLaunch(): boolean {
  return shownThisLaunch;
}

/** Test seam: a cold start. */
export function resetFirstBoardPickerSessionForTests(): void {
  shownThisLaunch = false;
}
