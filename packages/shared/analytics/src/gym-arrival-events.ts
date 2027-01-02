// Gym arrival (mobile, docs/product/gym-arrival.md): the app opened, listened
// for boards, and found the climber at one that is not their active board.
//
// Kept out of SHARED_EVENTS: www has no Bluetooth. Every property is a
// closed union. Never a serial, a Bluetooth id, a position, or which gym or board.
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
  // The card was in front of them, once per app opening and place. Props: { evidence, outcome, surface }.
  CardShown: 'Gym Arrival Card Shown',
  // They took the board: Switch or a board on the card, or a pick in the sheet that asks. Props: { evidence, surface }.
  Switched: 'Gym Arrival Switched',
  // ✕ on the card, or that sheet closed without a pick. Props: { evidence, surface }.
  Dismissed: 'Gym Arrival Dismissed',
  // Nobody tapped the card, and opening Climbs changed the board. Props: { evidence }.
  AutoSwitched: 'Gym Arrival Auto Switched',
  // The same with several boards to choose from: the sheet opened. Props: { evidence }.
  Asked: 'Gym Arrival Asked',
  // Props: { evidence, automatic }. `automatic` undos over `Auto Switched` is the number that
  // says whether switching by itself may stay on: above 1 in 10 it goes off.
  Undone: 'Gym Arrival Undone',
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

/** Where the climber answered: the card on Home, the card above the Climbs list, or the sheet that asks. */
export const GYM_ARRIVAL_SURFACES = ['home_card', 'climbs_card', 'sheet'] as const;
export type GymArrivalSurface = (typeof GYM_ARRIVAL_SURFACES)[number];
export type GymArrivalCardSurface = Exclude<GymArrivalSurface, 'sheet'>;

type GymArrivalEvent<Name extends GymArrivalEventName, Properties> = { name: Name; properties: Properties };
type SurfaceProps = { evidence: GymArrivalEvidence; surface: GymArrivalSurface };
type CardShownProps = GymArrivalFoundProps & { surface: GymArrivalCardSurface };

export function gymArrivalCardShown({
  evidence,
  outcome,
  surface,
}: CardShownProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.CardShown, CardShownProps> {
  return { name: GYM_ARRIVAL_EVENTS.CardShown, properties: { evidence, outcome, surface } };
}

export function gymArrivalSwitched({
  evidence,
  surface,
}: SurfaceProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.Switched, SurfaceProps> {
  return { name: GYM_ARRIVAL_EVENTS.Switched, properties: { evidence, surface } };
}

export function gymArrivalDismissed({
  evidence,
  surface,
}: SurfaceProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.Dismissed, SurfaceProps> {
  return { name: GYM_ARRIVAL_EVENTS.Dismissed, properties: { evidence, surface } };
}

type EvidenceProps = { evidence: GymArrivalEvidence };

export function gymArrivalAutoSwitched({
  evidence,
}: EvidenceProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.AutoSwitched, EvidenceProps> {
  return { name: GYM_ARRIVAL_EVENTS.AutoSwitched, properties: { evidence } };
}

export function gymArrivalAsked({
  evidence,
}: EvidenceProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.Asked, EvidenceProps> {
  return { name: GYM_ARRIVAL_EVENTS.Asked, properties: { evidence } };
}

type UndoneProps = { evidence: GymArrivalEvidence; automatic: boolean };

export function gymArrivalUndone({
  evidence,
  automatic,
}: UndoneProps): GymArrivalEvent<typeof GYM_ARRIVAL_EVENTS.Undone, UndoneProps> {
  return { name: GYM_ARRIVAL_EVENTS.Undone, properties: { evidence, automatic } };
}
