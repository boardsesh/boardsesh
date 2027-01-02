import type { Arrival } from '../../../lib/gym-arrival/arrival-store';
import { placeOfBoard } from '../../../lib/gym-arrival/arrival-place';
import { GYM_B, testBoard } from '../../../lib/gym-arrival/__tests__/arrival-test-boards';

export const FIRST = testBoard('b1', GYM_B, { name: 'Kilter Original' });
export const SECOND = testBoard('b2', GYM_B, { name: 'The cave' });

const common = {
  evidence: 'serial',
  place: placeOfBoard(FIRST),
  userId: 'me',
  detectedAt: 0,
  settled: true,
} as const;

export const SWITCH: Arrival = { ...common, outcome: 'switch', board: FIRST };
export const ASK: Arrival = { ...common, outcome: 'ask', boards: [FIRST, SECOND] };
export const CARD: Arrival = { ...common, outcome: 'card', boards: [FIRST], evidence: 'gps' };
