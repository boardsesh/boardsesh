import { useState } from 'react';
import { answersOf, canToggle, toggled, type AnswerScope } from './answer-scope';

type Changes<Answer> = readonly (readonly [id: string, answer: Answer])[];
type Options<Answer> = {
  /** A new one each time the sheet opens. Then everybody is ticked again. */
  opening: object;
  ids: readonly string[];
  /** What a send says now. */
  nowOf: (id: string) => Answer;
  isSame: (had: Answer, given: Answer) => boolean;
  /** What is left of an answer for one that is taken out of it. */
  without: (had: Answer) => Answer;
  /** Whether one that is not ticked can have what was tapped. */
  canHave?: (id: string, answer: Answer) => boolean;
  /** Counts at once. */
  apply: (changes: Changes<Answer>) => void;
};

/** The ticks of a sheet about several sends, and who gets what because of them. */
export function useAnswerScope<Answer>({
  opening,
  ids,
  nowOf,
  isSame,
  without,
  canHave = () => true,
  apply,
}: Options<Answer>) {
  const [started, setStarted] = useState(opening);
  // Null until they change something, so what comes in while they look is still what a send had.
  const [changed, setChanged] = useState<AnswerScope<Answer> | null>(null);
  const isNew = started !== opening;
  if (isNew) {
    setStarted(opening);
    setChanged(null);
  }
  const scope: AnswerScope<Answer> = (isNew ? null : changed) ?? {
    before: new Map(ids.map((id) => [id, nowOf(id)])),
    given: null,
    out: new Set(),
  };
  const change = (next: AnswerScope<Answer>, isTap: boolean) => {
    const last = answersOf(scope, isSame, without);
    setChanged(next);
    const changes = [...answersOf(next, isSame, without)].filter(
      ([id, answer]) => (isTap && !next.out.has(id)) || answer !== last.get(id),
    );
    if (changes.length > 0) {
      apply(changes);
    }
  };
  const { given, out } = scope;
  return {
    isTicked: (id: string) => !out.has(id),
    canToggle: (id: string) => canToggle(scope, id, ids) && !(out.has(id) && given && !canHave(id, given.answer)),
    // A toggle can restore an old answer or apply the group's current one.
    changeOnToggle: (id: string) => {
      const before = answersOf(scope, isSame, without).get(id);
      const after = answersOf(toggled(scope, id, ids), isSame, without).get(id);
      return before === after ? null : { before, after };
    },
    toggle: (id: string) => change(toggled(scope, id, ids), false),
    give: (answer: Answer) => change({ ...scope, given: { answer } }, true),
  };
}
