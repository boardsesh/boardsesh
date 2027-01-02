// Gym arrival (mobile, docs/product/gym-arrival.md): the app opened, listened
// for boards, and found the climber at one that is not their active board.
//
// Kept out of SHARED_EVENTS: www has no Bluetooth. Both properties are closed
// unions. Never a serial, a Bluetooth id, a position, or which gym or board.
//
// The scan behind it reports as Board Quickstart Scan Finished with the trigger
// 'app_open' (from 2027-01). Filter that trigger out of any series on the board
// picker: an app-open scan runs on most opens, and nobody sees it. It is sampled
// at 10% of sessions (event-sampling.ts) and carries no `bleEvidence*`.

export const GYM_ARRIVAL_EVENTS = {
  // Once per visit and finding, not once per app open. Props: { evidence, outcome }.
  // `outcome` is what ignoring the card leads to: nothing (`card`), a switch on
  // the way into Climbs (`switch`), or a question there (`ask`).
  Found: 'Gym Arrival Found',
} as const;

export type GymArrivalEventName = (typeof GYM_ARRIVAL_EVENTS)[keyof typeof GYM_ARRIVAL_EVENTS];

/** What named the board: its serial, a box this phone has used, or the gym's position or Wi-Fi. */
export const GYM_ARRIVAL_EVIDENCE = ['serial', 'known_box', 'box_and_gps', 'wifi', 'gps'] as const;
export type GymArrivalEvidence = (typeof GYM_ARRIVAL_EVIDENCE)[number];

export const GYM_ARRIVAL_OUTCOMES = ['card', 'switch', 'ask'] as const;
export type GymArrivalOutcome = (typeof GYM_ARRIVAL_OUTCOMES)[number];

export type GymArrivalFoundProps = { evidence: GymArrivalEvidence; outcome: GymArrivalOutcome };

export function gymArrivalFound(input: GymArrivalFoundProps): {
  name: typeof GYM_ARRIVAL_EVENTS.Found;
  properties: GymArrivalFoundProps;
} {
  return {
    name: GYM_ARRIVAL_EVENTS.Found,
    properties: { evidence: input.evidence, outcome: input.outcome },
  };
}
