import { isSameVersion } from '../../../modules/video-intake/src/library-contract';
import type { FinishMeasurement } from './finish-summary';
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

type Comparison = { text: string; top?: readonly boolean[] };

/**
 * Calls are in scan order. A single skipped video loses the alignment with the tester's answers.
 * A second pass measures repeatability on the same clips and never adds to the sample size.
 */
export function compareFinishes(
  answers: readonly boolean[],
  { group, requested, samples, skipped, status }: FinishMeasurement,
  previous?: readonly boolean[],
): Comparison {
  const sends = answers.filter(Boolean).length;
  if (
    group !== 'mixed' ||
    status !== 'complete' ||
    skipped !== 0 ||
    requested !== answers.length ||
    samples.length !== requested ||
    !sends ||
    sends === requested ||
    (previous && previous.length !== requested)
  ) {
    return { text: 'No comparison. Every selected video must finish the check.' };
  }
  const top = samples.map(({ priority }) => priority === 'possible');
  if (previous) {
    const same = top.filter((decision, index) => decision === previous[requested - 1 - index]).length;
    return { text: `Repeat only · same top priority decision for ${same} of ${requested} videos` };
  }
  const hits = top.filter((decision, index) => decision && answers[index]).length;
  const flagged = top.filter(Boolean).length;
  return {
    top,
    text: [
      `Tester marks · Sends ${sends} · Attempts ${requested - sends}`,
      `Top priority · Hits ${hits} · False alarms ${flagged - hits} · Missed sends ${sends - hits}`,
      `Precision ${rate(hits, flagged)} · Recall ${rate(hits, sends)}`,
    ].join('\n'),
  };
}
