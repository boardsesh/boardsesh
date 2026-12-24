import type { GhostPlacement } from '@boardsesh/video-compare';
import type { Rect } from './stage-layout';

const SMALLEST = 0.4;
const LARGEST = 2.5;
/** Two fingers always turn a little. Below this the climber meant to keep it level. */
const LEVEL_DEGREES = 3;
const NUDGE = { move: 0.01, size: 1.02, turn: 1 };

export type GhostTouch = {
  /** How far the fingers went, in points. */
  moved: { x: number; y: number };
  pinch: number;
  /** Degrees. */
  turned: number;
  /** Where on the stage the two fingers came down. That spot stays under them. */
  focus: { x: number; y: number } | null;
};

export const NO_TOUCH: GhostTouch = { moved: { x: 0, y: 0 }, pinch: 1, turned: 0, focus: null };

const within = (value: number, low: number, high: number) => {
  'worklet';
  return Math.min(high, Math.max(low, value));
};

/** Where the ghost ends up after a drag, pinch and turn that began at `from`. */
export function ghostAfter(frame: Rect, from: GhostPlacement, touch: GhostTouch): GhostPlacement {
  'worklet';
  const scale = within(from.scale * touch.pinch, SMALLEST, LARGEST);
  const free = from.turn + touch.turned;
  const turn = touch.turned !== 0 && Math.abs(free) < LEVEL_DEGREES ? 0 : free;
  const centre = { x: from.x * frame.width, y: from.y * frame.height };
  const focus = touch.focus
    ? { x: touch.focus.x - frame.left - frame.width / 2, y: touch.focus.y - frame.top - frame.height / 2 }
    : centre;
  const grown = scale / from.scale;
  const radians = ((turn - from.turn) * Math.PI) / 180;
  const arm = { x: (centre.x - focus.x) * grown, y: (centre.y - focus.y) * grown };
  const x = focus.x + arm.x * Math.cos(radians) - arm.y * Math.sin(radians) + touch.moved.x;
  const y = focus.y + arm.x * Math.sin(radians) + arm.y * Math.cos(radians) + touch.moved.y;
  // Never so far that it can't be grabbed again.
  return { x: within(x / frame.width, -0.9, 0.9), y: within(y / frame.height, -0.9, 0.9), scale, turn };
}

export type GhostNudge = 'left' | 'right' | 'up' | 'down' | 'bigger' | 'smaller' | 'turnLeft' | 'turnRight';

/** The same moves in small steps, for climbers who can't drag. */
export function nudgeGhost(from: GhostPlacement, nudge: GhostNudge): GhostPlacement {
  const { move, size, turn } = NUDGE;
  switch (nudge) {
    case 'left':
      return { ...from, x: Math.max(-0.9, from.x - move) };
    case 'right':
      return { ...from, x: Math.min(0.9, from.x + move) };
    case 'up':
      return { ...from, y: Math.max(-0.9, from.y - move) };
    case 'down':
      return { ...from, y: Math.min(0.9, from.y + move) };
    case 'bigger':
      return { ...from, scale: Math.min(LARGEST, from.scale * size) };
    case 'smaller':
      return { ...from, scale: Math.max(SMALLEST, from.scale / size) };
    case 'turnLeft':
      return { ...from, turn: from.turn - turn };
    case 'turnRight':
      return { ...from, turn: from.turn + turn };
  }
}
