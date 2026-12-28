import { completeMeasurement, intervals } from './finish-accuracy';
import type { FinishMeasurement } from './finish-summary';

export const foregroundBaseline = (run: FinishMeasurement) =>
  completeMeasurement(run) && run.samples.every(({ policy }) => policy?.device === 'automatic');

function nativeTime({ samples }: FinishMeasurement) {
  return (samples.reduce((sum, { scanMs }) => sum + scanMs, 0) / 1000).toFixed(1);
}

/**
 * The same in-memory selection is scanned in picker order twice. Both runs independently
 * verify each Photos version. Avoid inferring the processor from the OS or a JS lifecycle event.
 */
export function compareBackground(first: FinishMeasurement, again: FinishMeasurement): string | undefined {
  const device = again.samples[0]?.policy?.device;
  if (
    !foregroundBaseline(first) ||
    !completeMeasurement(again) ||
    first.requested !== again.requested ||
    first.group !== again.group ||
    (device !== 'cpu' && device !== 'neuralEngine')
  ) {
    return undefined;
  }
  let paired = 0;
  let lost = 0;
  let gained = 0;
  const crossed = [0, 0, 0];
  let priority = 0;
  let top = 0;
  let prompts = 0;
  for (const [index, before] of first.samples.entries()) {
    const after = again.samples[index];
    if (
      !before.policy ||
      after.policy?.device !== device ||
      before.durationMs !== after.durationMs ||
      before.policy.openedMs !== after.policy.openedMs
    ) {
      return undefined;
    }
    const from = before.policy.band;
    const to = after.policy.band;
    if (from !== null && to !== null) {
      paired++;
      // Each step between bands crosses one threshold, in either direction.
      for (let boundary = Math.min(from, to); boundary < Math.max(from, to); boundary++) {
        crossed[boundary]++;
      }
    } else if (from !== null) {
      lost++;
    } else if (to !== null) {
      gained++;
    }
    if (before.priority !== after.priority) {
      priority++;
    }
    if ((before.priority === 'possible') !== (after.priority === 'possible')) {
      top++;
    }
    if (before.policy.askOnAttempt !== after.policy.askOnAttempt) {
      prompts++;
    }
  }
  return [
    `Background repeat · ${first.requested} videos · ${device === 'cpu' ? 'CPU' : 'Prefer Neural Engine'}`,
    `Native calls · Vision default ${nativeTime(first)} s · background ${nativeTime(again)} s`,
    `Scores · ${paired} paired · ${lost} lost · ${gained} gained · ${first.requested - paired - lost - gained} absent on both`,
    `Threshold crossings · 0.3 × ${crossed[0]} · 0.5 × ${crossed[1]} · 0.8 × ${crossed[2]}`,
    `Changed · ${priority} priorities · ${top} top decisions · ${prompts} logged attempt prompts`,
    intervals('Replays', 'loop', first.samples, again.samples),
    intervals('Trims', 'trim', first.samples, again.samples),
  ].join('\n');
}
