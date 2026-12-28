import type { EndingReading } from '../../../modules/attempt-storage/src';
import { isSameVersion } from '../../../modules/video-intake/src/library-contract';
import type { ReadDevice } from '../attempts/read-ending';
import { needsAttemptConfirmation, openingTrim, reviewEnding } from '../attempts/review-groups';
import type { FinishMeasurement, FinishSample } from './finish-summary';
import type { FinishBatch } from './measure-finishes';

function fullyLinked({ requested, videos }: FinishBatch) {
  return requested === videos.length && requested > 0 && new Set(videos.map(({ link }) => link)).size === requested;
}

/** The second picker can return the sends in any order. Never infer identity from a date or duration. */
export function markSends(batch: FinishBatch, sends: FinishBatch): readonly boolean[] | undefined {
  if (!fullyLinked(batch) || !fullyLinked(sends) || sends.requested >= batch.requested) {
    return undefined;
  }
  const originals = new Map(batch.videos.map(({ link, version }) => [link, version]));
  for (const { link, version } of sends.videos) {
    const before = originals.get(link);
    if (!before || !isSameVersion(before, version) || before.editedAtMs !== version.editedAtMs) {
      return undefined;
    }
  }
  const marked = new Set(sends.videos.map(({ link }) => link));
  return batch.videos.map(({ link }) => marked.has(link));
}

function rate(hits: number, total: number) {
  return total ? `${hits}/${total} (${((100 * hits) / total).toFixed(1)}%)` : 'unavailable';
}

function scoreBand(rank?: number) {
  if (rank === undefined) {
    return null;
  }
  if (rank < 0.3) {
    return 0;
  }
  if (rank < 0.5) {
    return 1;
  }
  return rank < 0.8 ? 2 : 3;
}

/** Compare what the player can show, including an opening cut without a release. */
export function finishDecision(raw: EndingReading, durationMs: number, openedMs: number, device?: ReadDevice) {
  const hint = reviewEnding(raw, durationMs, openedMs);
  const loop = hint?.loop;
  const { rank } = raw;
  const valid = rank === undefined || (Number.isFinite(rank) && rank >= 0 && rank <= 1);
  const policy: FinishSample['policy'] =
    device && valid
      ? {
          device,
          openedMs,
          band: scoreBand(rank),
          askOnAttempt: hint?.priority === 'possible' || needsAttemptConfirmation(hint ?? undefined),
          // Framing alone can raise priority but cannot clear the warning before posting.
          remindOnSend: hint?.priority !== 'possible' || hint.checkLoggedSend === true,
        }
      : undefined;
  return {
    ...(policy && { policy }),
    priority: hint?.priority ?? ('manual' as const),
    loop: loop ? { startMs: Math.round(loop[0] * 1000), endMs: Math.round(loop[1] * 1000) } : undefined,
    trim: hint?.trim ?? openingTrim(raw, durationMs, openedMs),
    crowded: raw.reviewOnlyCrowded === 1 || raw.reviewOnlyStartMs !== undefined || raw.reviewOnlyInterrupted === 1,
  };
}

type Comparison = { text: string; baseline?: FinishMeasurement };

export function intervals(
  label: string,
  key: 'loop' | 'trim',
  first: readonly FinishSample[],
  repeat: readonly FinishSample[],
) {
  let both = 0;
  let moved = 0;
  let lost = 0;
  let gained = 0;
  for (const [index, sample] of first.entries()) {
    const before = sample[key];
    const after = repeat[index][key];
    if (before && after) {
      both++;
      if (Math.abs(before.startMs - after.startMs) > 250 || Math.abs(before.endMs - after.endMs) > 250) {
        moved++;
      }
    } else if (before) {
      lost++;
    } else if (after) {
      gained++;
    }
  }
  return `${label} · ${both} on both runs · ${moved} moved over 250 ms · ${lost} lost · ${gained} gained`;
}

export function completeMeasurement({ requested, samples, status, skipped }: FinishMeasurement) {
  return status === 'complete' && skipped === 0 && requested > 0 && samples.length === requested;
}

/** Mixed batches have an optional, complete set of marks in the original picker order. */
export function validFinishMarks({ group, requested }: FinishMeasurement, answers?: readonly boolean[]) {
  return (
    !answers || (group === 'mixed' && answers.length === requested && answers.includes(true) && answers.includes(false))
  );
}

/**
 * Calls are in scan order. A single skipped video loses the alignment with the tester's answers.
 * A second pass measures repeatability on the same clips and never adds to the sample size.
 */
export function compareFinishes(
  answers: readonly boolean[] | undefined,
  measurement: FinishMeasurement,
  previous?: FinishMeasurement,
): Comparison {
  const { group, requested, samples } = measurement;
  const sends = answers?.filter(Boolean).length ?? 0;
  if (!completeMeasurement(measurement) || !validFinishMarks(measurement, answers)) {
    return { text: 'No comparison. Every selected video must finish the check.' };
  }
  if (previous) {
    const first = previous.samples;
    // Version checks already matched the selected assets. Restore picker order before comparing.
    const repeat = [...samples].reverse();
    if (
      !completeMeasurement(previous) ||
      group !== previous.group ||
      requested !== previous.requested ||
      repeat.some((sample, index) => sample.durationMs !== first[index].durationMs)
    ) {
      return { text: 'No comparison. Check the same videos in both runs.' };
    }
    const same = repeat.filter(
      ({ priority }, index) => (priority === 'possible') === (first[index].priority === 'possible'),
    ).length;
    return {
      text: [
        `Repeat only · same top priority decision for ${same} of ${requested} videos`,
        intervals('Replays', 'loop', first, repeat),
        intervals('Trims', 'trim', first, repeat),
      ].join('\n'),
    };
  }
  if (!answers) {
    return { text: '', baseline: measurement };
  }
  const top = samples.map(({ priority }) => priority === 'possible');
  const hits = top.filter((decision, index) => decision && answers[index]).length;
  const flagged = top.filter(Boolean).length;
  return {
    baseline: measurement,
    text: [
      `Tester marks · Sends ${sends} · Attempts ${requested - sends}`,
      `Top priority · Hits ${hits} · False alarms ${flagged - hits} · Missed sends ${sends - hits}`,
      `Precision ${rate(hits, flagged)} · Recall ${rate(hits, sends)}`,
    ].join('\n'),
  };
}
