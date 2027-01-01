import { completeMeasurement, intervals, validFinishMarks } from './finish-accuracy';
import type { FinishMeasurement, FinishSample } from './finish-summary';

export const foregroundBaseline = (run: FinishMeasurement) =>
  completeMeasurement(run) &&
  (run.samples.every(({ policy }) => policy?.device === 'automatic') ||
    run.samples.every(({ policy }) => policy?.device === 'androidCpu'));

function nativeTime({ samples }: FinishMeasurement) {
  return (samples.reduce((sum, { scanMs }) => sum + scanMs, 0) / 1000).toFixed(1);
}

/** An unchanged count of top picks can hide a lost send and a new false alarm. Compare in picker order. */
function markedChanges(first: FinishMeasurement, again: FinishMeasurement, answers?: readonly boolean[]) {
  const labels = first.group === 'mixed' ? answers : first.samples.map(() => first.group === 'sends');
  if (!labels) {
    return [];
  }
  const sends = labels.filter(Boolean).length;
  const attempts = labels.length - sends;
  const changed = (send: boolean, nowTop: boolean) =>
    first.samples.filter(
      (before, index) =>
        labels[index] === send &&
        (before.priority === 'possible') !== nowTop &&
        (again.samples[index].priority === 'possible') === nowTop,
    ).length;
  const totals = (send: boolean, check: (policy: NonNullable<FinishSample['policy']>) => boolean) =>
    [first, again]
      .map(
        ({ samples }) =>
          samples.filter(({ policy }, index) => labels[index] === send && policy && !check(policy)).length,
      )
      .join(' → ');
  const lines = [
    `Tester labels · Sends ${sends} · Attempts ${attempts} · foreground → background`,
    `Top picks · Sends lost ${changed(true, false)} · Recovered ${changed(true, true)}`,
    `False alarms · Added ${changed(false, true)} · Cleared ${changed(false, false)}`,
  ];
  // Simulate both possible log labels. The tester never reads the actual logbook.
  if (sends) {
    lines.push(`If logged as attempts · Sends left as attempts · ${totals(true, (policy) => policy.askOnAttempt)}`);
  }
  if (attempts) {
    lines.push(
      `If logged as sends · Attempts without a finish reminder · ${totals(false, (policy) => policy.remindOnSend)}`,
    );
  }
  return lines;
}

/**
 * The same in-memory selection is scanned in picker order twice. Both runs independently
 * verify each Photos version. Avoid inferring the processor from the OS or a JS lifecycle event.
 */
export function compareBackground(
  first: FinishMeasurement,
  again: FinishMeasurement,
  answers?: readonly boolean[],
): string | undefined {
  const device = again.samples[0]?.policy?.device;
  const android = first.samples[0]?.policy?.device === 'androidCpu';
  if (
    !foregroundBaseline(first) ||
    !completeMeasurement(again) ||
    first.requested !== again.requested ||
    first.group !== again.group ||
    !validFinishMarks(first, answers) ||
    (android ? device !== 'androidCpu' : device !== 'cpu' && device !== 'neuralEngine')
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
  let remindersAdded = 0;
  let remindersRemoved = 0;
  for (const [index, before] of first.samples.entries()) {
    const after = again.samples[index];
    if (
      !before.policy ||
      !after.policy ||
      after.policy.device !== device ||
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
    if (before.policy.remindOnSend !== after.policy.remindOnSend) {
      if (after.policy.remindOnSend) {
        remindersAdded++;
      } else {
        remindersRemoved++;
      }
    }
  }
  return [
    `Background repeat · ${first.requested} videos · ${device === 'neuralEngine' ? 'Prefer Neural Engine' : 'CPU'}`,
    `Native calls · ${android ? 'MoveNet CPU' : 'Vision default'} ${nativeTime(first)} s · background ${nativeTime(again)} s`,
    `Scores · ${paired} paired · ${lost} lost · ${gained} gained · ${first.requested - paired - lost - gained} absent on both`,
    `Threshold crossings · 0.3 × ${crossed[0]} · 0.5 × ${crossed[1]} · 0.8 × ${crossed[2]}`,
    `Changed · ${priority} priorities · ${top} top decisions · ${prompts} logged attempt prompts`,
    `Finish reminders on logged sends · ${remindersAdded} added · ${remindersRemoved} removed`,
    ...markedChanges(first, again, answers),
    intervals('Replays', 'loop', first.samples, again.samples),
    intervals('Trims', 'trim', first.samples, again.samples),
  ].join('\n');
}
