import { useMemo, useState } from 'react';
import { splitAt, turnKey, turnLoop, turnPreviewStart, turnRanges, type TurnBreak } from '../../lib/attempts/turns';

/** `pausedAt`: stopped at this second of the part, where they tried to split it. */
type Selection = {
  index: number;
  edge?: number;
  cue?: number;
  pausedAt?: number;
  fromStart?: boolean;
  version: number;
};

type CutOptions = {
  durationMs: number;
  /** Where the phone found a break. */
  suggestions: readonly TurnBreak[];
  /** The parts that are in review already. */
  added: ReadonlySet<string>;
};

/** Where one recording is split, which part of it they look at, and which parts they want. */
export function useTurnCuts({ durationMs, suggestions, added }: CutOptions) {
  const [breaks, setBreaks] = useState(suggestions);
  const [selection, setSelection] = useState<Selection>({ index: 0, version: 0 });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [isTooShort, setTooShort] = useState(false);
  const { index, cue, pausedAt, version } = selection;
  const ranges = turnRanges(breaks, durationMs);
  const current = ranges[index];
  const key = turnKey(current);
  const last = ranges.length - 1;
  const edge = selection.edge ?? Math.min(index, last - 1);
  const mark: TurnBreak | undefined = breaks[edge];
  const hasCuts = breaks.length > 0;
  const [startsAt, endsAt] = turnLoop(current);
  const [loopsFrom, loopsTo] = turnLoop(current, cue);
  const hasLoop = hasCuts && cue !== undefined;
  // Manual edits can leave a cue in the wrong part. Only use the scan's original ranges.
  const previewStart = breaks === suggestions && !selection.fromStart ? turnPreviewStart(current, breaks, index) : 0;
  const loop = useMemo(
    () => (hasLoop ? ([loopsFrom - startsAt, loopsTo - startsAt] as const) : null),
    [hasLoop, loopsFrom, loopsTo, startsAt],
  );

  const show = (next: number, at?: number) => {
    setTooShort(false);
    setSelection({ index: next, edge: at === undefined ? undefined : edge, cue: at, version: version + 1 });
  };
  const update = (next: readonly TurnBreak[], nextIndex: number) => {
    // An earlier selection never authorises a different interval.
    const unchanged = turnRanges(next, durationMs)
      .map(turnKey)
      .filter((id) => selected.has(id));
    setSelected(new Set(unchanged));
    setBreaks(next);
    show(nextIndex);
  };
  return {
    hasCuts,
    index,
    total: ranges.length,
    current,
    /** Another one is another start of the page. */
    version,
    pausedAt,
    openingAt: pausedAt ?? loop?.[0] ?? previewStart,
    isTooShort,
    isSelected: selected.has(key),
    isAdded: added.has(key),
    /** What Add takes. */
    chosen: ranges.filter((range) => selected.has(turnKey(range)) && !added.has(turnKey(range))),
    /** The part is all there is to see and to drag through. In seconds, and null for all of the recording. */
    kept: hasCuts ? { start: startsAt, end: endsAt } : null,
    /** The seconds beside a break, which go over and over. Counted from the start of the part. */
    loop,
    onPrevious: index > 0 ? () => show(index - 1) : null,
    onNext: index < last ? () => show(index + 1) : null,
    /** Back to the whole part. */
    onPart:
      hasLoop || previewStart > 0
        ? () => {
            setTooShort(false);
            setSelection({ index, version: version + 1, fromStart: true });
          }
        : null,
    onBefore: mark ? () => show(edge, mark.before ?? mark.at) : null,
    onAfter: mark ? () => show(edge + 1, mark.after ?? mark.at) : null,
    onJoin:
      index < last
        ? () =>
            update(
              breaks.filter((_, each) => each !== index),
              index,
            )
        : null,
    onReset: breaks === suggestions ? null : () => update(suggestions, 0),
    onToggle: () => {
      const next = new Set(selected);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      setSelected(next);
    },
    /** At this second of the part. */
    split: (at: number) => {
      const next = splitAt(breaks, durationMs, (hasCuts ? startsAt : 0) + at);
      if (next) {
        update(next.breaks, next.index);
      } else {
        setTooShort(true);
        setSelection({ ...selection, pausedAt: at, version: version + 1 });
      }
    },
  };
}
export type TurnCuts = ReturnType<typeof useTurnCuts>;
