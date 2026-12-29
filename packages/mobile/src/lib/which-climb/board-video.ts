import { lightSearch, type LightMoment } from '@boardsesh/active-holds';
import { autoLineUp } from './auto-line-up';
import { isLinedUp, isSoundLineUp } from './board-line-up';
import type { LitHoldTarget } from './lit-targets';
import { confirmFrameLights, frameLights } from './frame-lights';
import { readGridVideo, type InspectTitle, type ReadFrame, type VideoGridFrame } from './video-grid-frame';

export type BoardFrame = NonNullable<Awaited<ReturnType<typeof autoLineUp>>> & {
  frame: VideoGridFrame;
  atSeconds: number;
};

// Include the lead-in and the landing, when the climber is often out of the way.
function moments(end: number, pinned?: number) {
  if (pinned !== undefined) {
    return [Math.min(end, pinned)];
  }
  const times = [0];
  for (const fraction of [0.16, 0.52, 0.92]) {
    const at = end * fraction;
    if (at - times[times.length - 1] >= 1 / 30) {
      times.push(at);
    }
  }
  return times;
}

// Count short, sharp edges across the image. Limit each contribution so
// one hard border or caption cannot outweigh a field of textured holds.
function detail({ width, height, data }: VideoGridFrame) {
  let total = 0;
  for (let row = 1; row < height; row++) {
    for (let col = 1; col < width; col++) {
      const at = 4 * (row * width + col) + 1;
      const across = Math.abs(data[at] - data[at - 4]);
      const down = Math.abs(data[at] - data[at - width * 4]);
      total += Math.min(40, Math.max(0, across + down - 10));
    }
  }
  return total / (width * height);
}

async function sharpestFirst(times: number[], read: ReadFrame, signal: AbortSignal) {
  if (times.length === 1) {
    return times;
  }
  const ranked: { time: number; detail: number }[] = [];
  for (const time of times) {
    if (signal.aborted) {
      return [];
    }
    let frame: VideoGridFrame | undefined;
    try {
      frame = await read(time, true);
      ranked.push({ time, detail: detail(frame) });
    } catch {
      // If the decoder cannot resize the video, still try the regular scan.
      ranked.push({ time, detail: -1 });
    } finally {
      frame?.still.release();
    }
  }
  return ranked.sort((a, b) => b.detail - a.detail).map(({ time }) => time);
}

// Three lights can start a search. A fourth gives the scanner room for
// a reflection. Beyond that, extra picks can also be noise.
function visibleLights(
  frame: VideoGridFrame,
  target: LitHoldTarget,
  grid: BoardFrame['lineUp'],
  allowPair: boolean,
  atSeconds: number,
  readings?: LightMoment[],
) {
  try {
    const signals = frameLights(frame, target, grid);
    readings?.push({ atSeconds, signals });
    return Math.min(4, lightSearch(signals, false, allowPair).selected.size);
  } catch {
    // A scan failure shouldn't cost the climber an editable grid.
    return 0;
  }
}

type Alignment = Pick<BoardFrame, 'score' | 'confident'>;

function preferMoment(guess: Alignment, lights: number, best: Alignment, bestLights: number) {
  // A clear grid can be unlit. Prefer a searchable moment first,
  // then a confident grid. Never promote a weak grid to automatic.
  if (lights >= 3 !== bestLights >= 3) {
    return lights >= 3;
  }
  if (Boolean(lights) !== Boolean(bestLights)) {
    return lights > 0;
  }
  if (guess.confident !== best.confident) {
    return guess.confident;
  }
  return lights === bestLights ? guess.score > best.score : lights > bestLights;
}

/** Compare moments independently before checking repeated lights.
 * Keep only the best full-size image and the current candidate. */
export async function findBoardFrame(
  uri: string,
  target: LitHoldTarget,
  signal: AbortSignal,
  pinned?: number,
  allowPair = false,
  inspect?: InspectTitle,
): Promise<BoardFrame | null> {
  if (signal.aborted || (pinned !== undefined && (!Number.isFinite(pinned) || pinned < 0))) {
    return null;
  }
  let best: BoardFrame | null = null;
  let bestLights = 0;
  const releaseBest = () => best?.frame.still.release();
  try {
    return await readGridVideo(
      uri,
      async (end, read) => {
        const ordered = await sharpestFirst(moments(end, pinned), read, signal);
        const { boardName, layoutId } = target.board.config;
        const readings: LightMoment[] | undefined =
          ordered.length >= 3 && boardName === 'kilter' && layoutId === 8 ? [] : undefined;
        for (const atSeconds of ordered) {
          if (signal.aborted) {
            break;
          }
          let frame: VideoGridFrame | undefined;
          try {
            frame = await read(atSeconds);
            if (signal.aborted) {
              break;
            }
            const guess = await autoLineUp(frame, target, signal);
            if (signal.aborted) {
              break;
            }
            if (!guess || !Number.isFinite(guess.score) || !isLinedUp(guess.lineUp) || !isSoundLineUp(guess.lineUp)) {
              continue;
            }
            // A lower-ranked Homewall frame can still confirm an obscured light.
            const canConfirm = readings && !(best?.confident && bestLights >= 3);
            if (!canConfirm && best && !preferMoment(guess, 4, best, bestLights)) {
              continue;
            }
            // iOS can land on an adjacent frame. Never adjust a scrubbed time.
            const actual = frame.still.actualTime;
            const useActualTime = pinned === undefined && Number.isFinite(actual) && actual >= 0 && actual <= end;
            const decodedAt = useActualTime ? actual : atSeconds;
            let lights = 0;
            if (ordered.length > 1) {
              lights = visibleLights(frame, target, guess.lineUp, allowPair, decodedAt, readings);
              // Let a scrub or Back queued during scoring cancel navigation.
              await new Promise<void>((resolve) => setTimeout(resolve, 0));
              if (signal.aborted) {
                break;
              }
            }
            if (!best || preferMoment(guess, lights, best, bestLights)) {
              releaseBest();
              best = { ...guess, frame, atSeconds: decodedAt };
              bestLights = lights;
              if (best.confident && lights === 4) {
                break;
              }
            }
          } catch {
            // A single unreadable frame needn't rule out the whole recording.
          } finally {
            if (frame && frame !== best?.frame) {
              frame.still.release();
            }
          }
        }
        if (signal.aborted) {
          releaseBest();
          best = null;
        }
        if (best && !best.confident && readings && readings.length >= 3) {
          confirmFrameLights(best.frame, best.atSeconds, readings);
        }
        return best;
      },
      inspect && { atSeconds: pinned ?? 0, inspect, signal },
    );
  } catch {
    // Releasing the native player can itself fail on a disappearing library file.
    releaseBest();
    return null;
  }
}
