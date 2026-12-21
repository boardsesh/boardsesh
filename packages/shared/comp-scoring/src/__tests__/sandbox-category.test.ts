import { describe, expect, it } from 'vitest';
import { entrantLogbookTicks } from '../logbook';
import type { CategoryState } from '../state-types';
import type { CategoryStatus, FoldRung, RungState } from '../types';
import { EventLog, fold, makeDivision, makeEntrant, makeRung } from './fixtures';

/**
 * The Sandbox TB2 shape: one category, 15 entrants, 3 lives. Women (W1–W6)
 * start on rung 1, Open (O1–O9) join on rung 3. Seven rungs, and rung 4 has a
 * spare (r4s) that the host swaps in mid-rung. The judge mis-taps a fall on
 * rung 2 and undoes it.
 *
 * Each line: an action, then the state after it:
 *   live rung · up now · next two | how many in, through, waiting | who is out
 *   and where | lives lost by those still climbing | the host prompt.
 */
const SCRIPT = `
ready    | - up - next - | in 0 thr 0 wait 15 | out - | lost - | -
start    | r1 up W1 next W2,W3 | in 6 thr 0 wait 9 | out - | lost - | -
W1 top   | r1 up W2 next W3,W4 | in 5 thr 1 wait 9 | out - | lost - | -
W2 top   | r1 up W3 next W4,W5 | in 4 thr 2 wait 9 | out - | lost - | -
W3 fall  | r1 up W4 next W5,W6 | in 4 thr 2 wait 9 | out - | lost W3-1 | -
W4 top   | r1 up W5 next W6,W3 | in 3 thr 3 wait 9 | out - | lost W3-1 | -
W5 top   | r1 up W6 next W3 | in 2 thr 4 wait 9 | out - | lost W3-1 | -
W6 top   | r1 up W3 next - | in 1 thr 5 wait 9 | out - | lost W3-1 | -
W3 top   | r1 up - next - | in 0 thr 6 wait 9 | out - | lost W3-1 | next_rung
next     | r2 up W1 next W2,W3 | in 6 thr 0 wait 9 | out - | lost W3-1 | -
W1 top   | r2 up W2 next W3,W4 | in 5 thr 1 wait 9 | out - | lost W3-1 | -
W2 fall  | r2 up W3 next W4,W5 | in 5 thr 1 wait 9 | out - | lost W2-1,W3-1 | -
W3 top   | r2 up W4 next W5,W6 | in 4 thr 2 wait 9 | out - | lost W2-1,W3-1 | -
W4 fall  | r2 up W5 next W6,W2 | in 4 thr 2 wait 9 | out - | lost W2-1,W3-1,W4-1 | -
W5 fall  | r2 up W6 next W2,W4 | in 4 thr 2 wait 9 | out - | lost W2-1,W3-1,W4-1,W5-1 | -
W6 fall  | r2 up W2 next W4,W5 | in 4 thr 2 wait 9 | out - | lost W2-1,W3-1,W4-1,W5-1,W6-1 | -
undo     | r2 up W6 next W2,W4 | in 4 thr 2 wait 9 | out - | lost W2-1,W3-1,W4-1,W5-1 | -
W6 top   | r2 up W2 next W4,W5 | in 3 thr 3 wait 9 | out - | lost W2-1,W3-1,W4-1,W5-1 | -
W2 top   | r2 up W4 next W5 | in 2 thr 4 wait 9 | out - | lost W2-1,W3-1,W4-1,W5-1 | -
W4 fall  | r2 up W5 next W4 | in 2 thr 4 wait 9 | out - | lost W2-1,W3-1,W4-2,W5-1 | -
W5 top   | r2 up W4 next - | in 1 thr 5 wait 9 | out - | lost W2-1,W3-1,W4-2,W5-1 | -
W4 fall  | r2 up - next - | in 0 thr 5 wait 9 | out W4@r2 | lost W2-1,W3-1,W5-1 | next_rung
next     | r3 up W1 next W2,W3 | in 14 thr 0 wait 0 | out W4@r2 | lost W2-1,W3-1,W5-1 | -
W1 top   | r3 up W2 next W3,W5 | in 13 thr 1 wait 0 | out W4@r2 | lost W2-1,W3-1,W5-1 | -
W2 fall  | r3 up W3 next W5,W6 | in 13 thr 1 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-1 | -
W3 top   | r3 up W5 next W6,O1 | in 12 thr 2 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-1 | -
W5 fall  | r3 up W6 next O1,O2 | in 12 thr 2 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2 | -
W6 top   | r3 up O1 next O2,O3 | in 11 thr 3 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2 | -
O1 top   | r3 up O2 next O3,O4 | in 10 thr 4 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2 | -
O2 top   | r3 up O3 next O4,O5 | in 9 thr 5 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2 | -
O3 fall  | r3 up O4 next O5,O6 | in 9 thr 5 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1 | -
O4 top   | r3 up O5 next O6,O7 | in 8 thr 6 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1 | -
O5 top   | r3 up O6 next O7,O8 | in 7 thr 7 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1 | -
O6 fall  | r3 up O7 next O8,O9 | in 7 thr 7 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1,O6-1 | -
O7 top   | r3 up O8 next O9,W2 | in 6 thr 8 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1,O6-1 | -
O8 top   | r3 up O9 next W2,W5 | in 5 thr 9 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1,O6-1 | -
O9 fall  | r3 up W2 next W5,O3 | in 5 thr 9 wait 0 | out W4@r2 | lost W2-2,W3-1,W5-2,O3-1,O6-1,O9-1 | -
W2 fall  | r3 up W5 next O3,O6 | in 4 thr 9 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-1,O9-1 | -
W5 top   | r3 up O3 next O6,O9 | in 3 thr 10 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-1,O9-1 | -
O3 top   | r3 up O6 next O9 | in 2 thr 11 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-1,O9-1 | -
O6 fall  | r3 up O9 next O6 | in 2 thr 11 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | -
O9 top   | r3 up O6 next - | in 1 thr 12 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | -
O6 top   | r3 up - next - | in 0 thr 13 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | next_rung
next     | r4 up W1 next W3,W5 | in 13 thr 0 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | -
W1 fall  | r4 up W3 next W5,W6 | in 13 thr 0 wait 0 | out W2@r3,W4@r2 | lost W1-1,W3-1,W5-2,O3-1,O6-2,O9-1 | -
W3 fall  | r4 up W5 next W6,O1 | in 13 thr 0 wait 0 | out W2@r3,W4@r2 | lost W1-1,W3-2,W5-2,O3-1,O6-2,O9-1 | -
W5 top   | r4 up W6 next O1,O2 | in 12 thr 1 wait 0 | out W2@r3,W4@r2 | lost W1-1,W3-2,W5-2,O3-1,O6-2,O9-1 | -
W6 fall  | r4 up O1 next O2,O3 | in 12 thr 1 wait 0 | out W2@r3,W4@r2 | lost W1-1,W3-2,W5-2,W6-1,O3-1,O6-2,O9-1 | -
O1 fall  | r4 up O2 next O3,O4 | in 12 thr 1 wait 0 | out W2@r3,W4@r2 | lost W1-1,W3-2,W5-2,W6-1,O1-1,O3-1,O6-2,O9-1 | -
swap     | r4s up W1 next W3,W5 | in 13 thr 0 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | -
W1 top   | r4s up W3 next W5,W6 | in 12 thr 1 wait 0 | out W2@r3,W4@r2 | lost W3-1,W5-2,O3-1,O6-2,O9-1 | -
W3 fall  | r4s up W5 next W6,O1 | in 12 thr 1 wait 0 | out W2@r3,W4@r2 | lost W3-2,W5-2,O3-1,O6-2,O9-1 | -
W5 fall  | r4s up W6 next O1,O2 | in 11 thr 1 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O3-1,O6-2,O9-1 | -
W6 top   | r4s up O1 next O2,O3 | in 10 thr 2 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O3-1,O6-2,O9-1 | -
O1 fall  | r4s up O2 next O3,O4 | in 10 thr 2 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O1-1,O3-1,O6-2,O9-1 | -
O2 top   | r4s up O3 next O4,O5 | in 9 thr 3 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O1-1,O3-1,O6-2,O9-1 | -
O3 fall  | r4s up O4 next O5,O6 | in 9 thr 3 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O1-1,O3-2,O6-2,O9-1 | -
O4 fall  | r4s up O5 next O6,O7 | in 9 thr 3 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O1-1,O3-2,O4-1,O6-2,O9-1 | -
O5 top   | r4s up O6 next O7,O8 | in 8 thr 4 wait 0 | out W2@r3,W4@r2,W5@r4s | lost W3-2,O1-1,O3-2,O4-1,O6-2,O9-1 | -
O6 fall  | r4s up O7 next O8,O9 | in 7 thr 4 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O9-1 | -
O7 top   | r4s up O8 next O9,W3 | in 6 thr 5 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O9-1 | -
O8 fall  | r4s up O9 next W3,O1 | in 6 thr 5 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O8-1,O9-1 | -
O9 top   | r4s up W3 next O1,O3 | in 5 thr 6 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O8-1,O9-1 | -
W3 top   | r4s up O1 next O3,O4 | in 4 thr 7 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O8-1,O9-1 | -
O1 top   | r4s up O3 next O4,O8 | in 3 thr 8 wait 0 | out W2@r3,W4@r2,W5@r4s,O6@r4s | lost W3-2,O1-1,O3-2,O4-1,O8-1,O9-1 | -
O3 fall  | r4s up O4 next O8 | in 2 thr 8 wait 0 | out W2@r3,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W3-2,O1-1,O4-1,O8-1,O9-1 | -
O4 top   | r4s up O8 next - | in 1 thr 9 wait 0 | out W2@r3,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W3-2,O1-1,O4-1,O8-1,O9-1 | -
O8 top   | r4s up - next - | in 0 thr 10 wait 0 | out W2@r3,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W3-2,O1-1,O4-1,O8-1,O9-1 | next_rung
next     | r5 up W1 next W3,W6 | in 10 thr 0 wait 0 | out W2@r3,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W3-2,O1-1,O4-1,O8-1,O9-1 | -
W1 top   | r5 up W3 next W6,O1 | in 9 thr 1 wait 0 | out W2@r3,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W3-2,O1-1,O4-1,O8-1,O9-1 | -
W3 fall  | r5 up W6 next O1,O2 | in 8 thr 1 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost O1-1,O4-1,O8-1,O9-1 | -
W6 fall  | r5 up O1 next O2,O4 | in 8 thr 1 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O4-1,O8-1,O9-1 | -
O1 top   | r5 up O2 next O4,O5 | in 7 thr 2 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O4-1,O8-1,O9-1 | -
O2 fall  | r5 up O4 next O5,O7 | in 7 thr 2 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-1,O8-1,O9-1 | -
O4 fall  | r5 up O5 next O7,O8 | in 7 thr 2 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-1,O9-1 | -
O5 top   | r5 up O7 next O8,O9 | in 6 thr 3 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-1,O9-1 | -
O7 top   | r5 up O8 next O9,W6 | in 5 thr 4 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-1,O9-1 | -
O8 fall  | r5 up O9 next W6,O2 | in 5 thr 4 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-2,O9-1 | -
O9 fall  | r5 up W6 next O2,O4 | in 5 thr 4 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-2,O9-2 | -
W6 top   | r5 up O2 next O4,O8 | in 4 thr 5 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-2,O9-2 | -
O2 top   | r5 up O4 next O8,O9 | in 3 thr 6 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O6@r4s | lost W6-1,O1-1,O2-1,O4-2,O8-2,O9-2 | -
O4 fall  | r5 up O8 next O9 | in 2 thr 6 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s | lost W6-1,O1-1,O2-1,O8-2,O9-2 | -
O8 fall  | r5 up O9 next - | in 1 thr 6 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W6-1,O1-1,O2-1,O9-2 | -
O9 top   | r5 up - next - | in 0 thr 7 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W6-1,O1-1,O2-1,O9-2 | next_rung
next     | r6 up W1 next W6,O1 | in 7 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W6-1,O1-1,O2-1,O9-2 | -
W1 fall  | r6 up W6 next O1,O2 | in 7 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-1,O1-1,O2-1,O9-2 | -
W6 fall  | r6 up O1 next O2,O5 | in 7 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-2,O1-1,O2-1,O9-2 | -
O1 fall  | r6 up O2 next O5,O7 | in 7 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-2,O1-2,O2-1,O9-2 | -
O2 top   | r6 up O5 next O7,O9 | in 6 thr 1 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-2,O1-2,O2-1,O9-2 | -
O5 fall  | r6 up O7 next O9,W1 | in 6 thr 1 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-2,O1-2,O2-1,O5-1,O9-2 | -
O7 top   | r6 up O9 next W1,W6 | in 5 thr 2 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5 | lost W1-1,W6-2,O1-2,O2-1,O5-1,O9-2 | -
O9 fall  | r6 up W1 next W6,O1 | in 4 thr 2 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,W6-2,O1-2,O2-1,O5-1 | -
W1 top   | r6 up W6 next O1,O5 | in 3 thr 3 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,W6-2,O1-2,O2-1,O5-1 | -
W6 fall  | r6 up O1 next O5 | in 2 thr 3 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,O1-2,O2-1,O5-1 | -
O1 fall  | r6 up O5 next - | in 1 thr 3 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,O2-1,O5-1 | -
O5 top   | r6 up - next - | in 0 thr 4 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,O2-1,O5-1 | next_rung
next     | r7 up W1 next O2,O5 | in 4 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-1,O2-1,O5-1 | -
W1 fall  | r7 up O2 next O5,O7 | in 4 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-2,O2-1,O5-1 | -
O2 fall  | r7 up O5 next O7,W1 | in 4 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-2,O2-2,O5-1 | -
O5 fall  | r7 up O7 next W1,O2 | in 4 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-2,O2-2,O5-2 | -
O7 fall  | r7 up W1 next O2,O5 | in 4 thr 0 wait 0 | out W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost W1-2,O2-2,O5-2,O7-1 | -
W1 fall  | r7 up O2 next O5,O7 | in 3 thr 0 wait 0 | out W1@r7,W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost O2-2,O5-2,O7-1 | -
O2 fall  | r7 up O5 next O7 | in 2 thr 0 wait 0 | out W1@r7,W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O2@r7,O3@r4s,O4@r5,O6@r4s,O8@r5,O9@r6 | lost O5-2,O7-1 | -
O5 fall  | r7 up O7 next - | in 1 thr 0 wait 0 | out W1@r7,W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O2@r7,O3@r4s,O4@r5,O5@r7,O6@r4s,O8@r5,O9@r6 | lost O7-1 | -
O7 top   | r7 up - next - | in 0 thr 1 wait 0 | out W1@r7,W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O2@r7,O3@r4s,O4@r5,O5@r7,O6@r4s,O8@r5,O9@r6 | lost O7-1 | end_category
end      | - up - next - | in 0 thr 1 wait 0 | out W1@r7,W2@r3,W3@r5,W4@r2,W5@r4s,W6@r6,O1@r6,O2@r7,O3@r4s,O4@r5,O5@r7,O6@r4s,O8@r5,O9@r6 | lost O7-1 | -
`;

const RUNG_IDS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];

/** Plays the script's host and judge actions into rung states, a category status and an event log. */
class SandboxComp {
  readonly log = new EventLog();
  status: CategoryStatus = 'ready';
  private liveSlot = -1;
  private liveRungId = '';
  private states: Record<string, RungState> = {};

  get rungs(): FoldRung[] {
    const primaries = RUNG_IDS.map((id, index) => makeRung(id, index + 1, { state: this.states[id] ?? 'pending' }));
    return [...primaries, makeRung('r4s', 4, { spareOfRungId: 'r4', state: this.states.r4s ?? 'pending' })];
  }

  play(action: string): void {
    const [subject, verb] = action.split(' ');
    if (subject === 'ready') {
      return;
    }
    if (subject === 'start' || subject === 'next') {
      return this.advance();
    }
    if (subject === 'end') {
      this.status = 'finished';
      this.states[RUNG_IDS[this.liveSlot]] = 'done';
      return;
    }
    if (subject === 'undo') {
      this.log.void(this.log.events.at(-1)?.id ?? '');
      return;
    }
    if (subject === 'swap') {
      this.log.swap(this.liveRungId);
      this.liveRungId = 'r4s';
      return;
    }
    if (verb === 'top') {
      this.log.top(subject, this.liveRungId);
    } else if (verb === 'fall') {
      this.log.fall(subject, this.liveRungId);
    } else {
      throw new Error(`unknown action "${action}"`);
    }
  }

  private advance(): void {
    this.status = 'live';
    if (this.liveSlot >= 0) {
      this.states[RUNG_IDS[this.liveSlot]] = 'done';
    }
    this.liveSlot += 1;
    this.liveRungId = RUNG_IDS[this.liveSlot];
    this.states[this.liveRungId] = 'live';
  }
}

const ENTRANTS = [
  ...['W1', 'W2', 'W3', 'W4', 'W5', 'W6'].map((id, index) => makeEntrant(id, 'women', index + 1)),
  ...['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'O9'].map((id, index) => makeEntrant(id, 'open', index + 7)),
];
const DIVISIONS = [makeDivision('women', 1), makeDivision('open', 3)];

function foldSandbox(comp: SandboxComp): CategoryState {
  return fold({
    category: { status: comp.status, lives: 3 },
    divisions: DIVISIONS,
    rungs: comp.rungs,
    entrants: ENTRANTS,
    events: comp.log.events,
  });
}

function summarize(state: CategoryState): string {
  const count = (status: string) => state.entrants.filter((entrant) => entrant.status === status).length;
  const out = state.entrants
    .filter((entrant) => entrant.status === 'out')
    .map((entrant) => `${entrant.entrantId}@${entrant.outRungId}`);
  const lost = state.entrants
    .filter((entrant) => entrant.status !== 'out' && entrant.livesLeft < state.lives)
    .map((entrant) => `${entrant.entrantId}-${state.lives - entrant.livesLeft}`);
  return [
    `${state.liveRung?.rungId ?? '-'} up ${state.upNow ?? '-'} next ${state.upNext.join(',') || '-'}`,
    `in ${count('in')} thr ${count('through')} wait ${count('waiting')}`,
    `out ${out.join(',') || '-'}`,
    `lost ${lost.join(',') || '-'}`,
    state.hostPrompt ?? '-',
  ].join(' | ');
}

const STEPS = SCRIPT.trim()
  .split('\n')
  .map((line, index) => {
    const separator = line.indexOf('|');
    return {
      step: index + 1,
      action: line.slice(0, separator).trim(),
      expected: line
        .slice(separator + 1)
        .trim()
        .replace(/\s+/g, ' '),
    };
  });

describe('a full Sandbox-shaped category', () => {
  const comp = new SandboxComp();
  const states: CategoryState[] = [];

  it.each(STEPS)('step $step: $action', ({ action, expected }) => {
    comp.play(action);
    const state = foldSandbox(comp);
    states.push(state);
    expect(summarize(state)).toBe(expected);
    expect(state.rejected).toEqual([]);
  });

  it('keeps the undone fall out of every count', () => {
    const final = states.at(-1);
    expect(final?.voidedEventIds).toHaveLength(1);
    const w6 = final?.entrants.find((entrant) => entrant.entrantId === 'W6');
    expect(w6?.rungs.find((rung) => rung.rungId === 'r2')).toMatchObject({ goes: 1, toppedOnGo: 1 });
  });

  it('shows the swapped rung on the ladder with the spare in its place', () => {
    expect(states.at(-1)?.ladder.find((position) => position.position === 4)).toEqual({
      position: 4,
      rungId: 'r4s',
      primaryRungId: 'r4',
      replacedRungIds: ['r4'],
      phase: 'closed',
    });
  });

  it('ends with both podiums, shared places included', () => {
    const podiums = states.at(-1)?.standings.map(({ divisionId, rows }) => ({
      divisionId,
      places: rows.map((row) => `${row.sharedPlace ? '=' : ''}${row.place} ${row.entrantId}`),
    }));
    expect(podiums).toEqual([
      { divisionId: 'women', places: ['1 W1', '2 W6', '3 W3', '4 W5', '5 W2', '6 W4'] },
      { divisionId: 'open', places: ['1 O7', '=2 O2', '=2 O5', '4 O1', '5 O9', '=6 O4', '=6 O8', '8 O3', '9 O6'] },
    ]);
  });

  it('gives the logbook writer one tick per rung, swapped rung left out', () => {
    const final = states.at(-1);
    if (!final) {
      throw new Error('script did not run');
    }
    expect(entrantLogbookTicks(final, 'W5')).toEqual([
      { rungId: 'r1', status: 'flash', attemptCount: 1 },
      { rungId: 'r2', status: 'send', attemptCount: 2 },
      { rungId: 'r3', status: 'send', attemptCount: 2 },
      { rungId: 'r4s', status: 'attempt', attemptCount: 1 },
    ]);
  });
});
