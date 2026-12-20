import type { RestCadenceInput, RestCadenceConfig, RestCadenceState } from './rest-cadence';

/**
 * The anchor a CONFIGURE KEEP from onTheMinute onto afterTick keeps: the rest
 * counts from the last advance. An onTheMinute anchor is its grid's origin,
 * often whole beats before the last one fired, so kept as it is the first
 * afterTick deadline falls before or just after that beat: the spacing fence
 * refuses it, it goes stale, and nothing advances until a TICK, a RESET or a
 * CONFIGURE NOW (#6754 review). A paused clock loses the same stretch from the
 * rest it froze, so RESUME lands on the same rest.
 */
function restFromLastAdvance(
  previous: Pick<RestCadenceState, 'anchorMs' | 'lastFiredBeatMs' | 'isRunning' | 'pausedElapsedSeconds'>,
): Partial<Pick<RestCadenceState, 'anchorMs' | 'pausedElapsedSeconds'>> {
  if (previous.anchorMs === null || previous.lastFiredBeatMs === null) {
    return {};
  }
  const shiftMs = Math.max(0, previous.lastFiredBeatMs - previous.anchorMs);
  if (shiftMs === 0) {
    return {};
  }
  const anchorMs = previous.anchorMs + shiftMs;
  if (previous.isRunning) {
    return { anchorMs };
  }
  return { anchorMs, pausedElapsedSeconds: Math.max(0, previous.pausedElapsedSeconds - Math.ceil(shiftMs / 1000)) };
}

/**
 * Re-evaluate on every CAS attempt. A tick for the incoming queue item can
 * reach Redis before the builder's debounced stage edit. Legacy requests
 * without a target keep the unconditional CLEAR.
 */
export function configureRestAnchor(
  previous: RestCadenceState,
  input: RestCadenceInput,
  config: RestCadenceConfig,
  { nowMs, elapsedMs, graceMs }: { nowMs: number; elapsedMs: number; graceMs: number },
): Partial<RestCadenceState> {
  const anchor = input.anchor ?? 'KEEP';
  if (anchor === 'NOW') {
    return { anchorMs: nowMs - elapsedMs, pausedElapsedSeconds: 0, qualifyingTickAcceptedAtMs: null };
  }

  const matchingStageTick =
    previous.isRunning &&
    previous.mode === 'afterTick' &&
    previous.source === 'stage' &&
    previous.advanceOn !== 'deadline' &&
    previous.anchorMs !== null &&
    previous.qualifyingTickAcceptedAtMs != null &&
    previous.tickAcceptanceId != null &&
    input.tickQueueItemUuid != null &&
    previous.lastTick?.queueItemUuid === input.tickQueueItemUuid &&
    config.mode === 'afterTick' &&
    config.source === 'stage' &&
    config.advanceOn !== 'deadline' &&
    (config.advanceOn === 'tick' || previous.lastTick.status !== 'attempt');

  // CLEAR excludes the spent receipt, KEEP names the active one. A protected
  // CLEAR can also shorten a rest when a stage edit lands behind its tick.
  const sameReceipt = previous.tickAcceptanceId === input.tickAcceptanceId;
  const keepsStageTick = matchingStageTick && (anchor === 'CLEAR' ? !sameReceipt : sameReceipt);
  if (anchor === 'CLEAR' && !keepsStageTick) {
    return { anchorMs: null, qualifyingTickAcceptedAtMs: null };
  }
  if (previous.mode === 'onTheMinute' && config.mode === 'afterTick') {
    return restFromLastAdvance(previous);
  }

  // Offer one normal claim window only if shortening crosses from future
  // to already unclaimable.
  // The elapsed rest, the receipt and the FIRE spacing fence stay intact.
  if (
    keepsStageTick &&
    !previous.shortenedTick &&
    config.autoAdvance &&
    previous.anchorMs !== null &&
    previous.targetSeconds !== null &&
    config.targetSeconds !== null &&
    previous.qualifyingTickAcceptedAtMs != null &&
    previous.anchorMs + previous.targetSeconds * 1_000 > nowMs &&
    Math.max(previous.anchorMs + config.targetSeconds * 1_000, previous.qualifyingTickAcceptedAtMs) < nowMs - graceMs
  ) {
    return { qualifyingTickAcceptedAtMs: nowMs, shortenedTick: true };
  }
  return {};
}
