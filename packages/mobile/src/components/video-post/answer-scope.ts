/** Which sends of a row an answer is for, while its sheet is up. */
export type AnswerScope<Answer> = {
  /** What each of them had before the first change here. */
  before: ReadonlyMap<string, Answer>;
  /** What was tapped here. */
  given: { answer: Answer } | null;
  /** The ones that are not ticked. */
  out: ReadonlySet<string>;
};

/**
 * The answer of each send. A ticked one has what was tapped. One that is left out has what it had, unless that is the
 * very answer that it is left out of: then it has none, which `without` says for what it had.
 */
export function answersOf<Answer>(
  { before, given, out }: AnswerScope<Answer>,
  isSame: (one: Answer, other: Answer) => boolean,
  without: (had: Answer) => Answer,
): Map<string, Answer> {
  return new Map(
    [...before].map(([id, had]) => {
      if (!out.has(id)) {
        return [id, given ? given.answer : had];
      }
      return [id, given && !isSame(had, given.answer) ? had : without(had)];
    }),
  );
}

/** An answer is always for somebody, so the last tick stays. */
export const canToggle = ({ out }: Pick<AnswerScope<unknown>, 'out'>, id: string, ids: readonly string[]) =>
  out.has(id) || ids.some((each) => each !== id && !out.has(each));

export function toggled<Answer>(scope: AnswerScope<Answer>, id: string, ids: readonly string[]): AnswerScope<Answer> {
  if (!canToggle(scope, id, ids)) {
    return scope;
  }
  const out = new Set(scope.out);
  if (!out.delete(id)) {
    out.add(id);
  }
  return { ...scope, out };
}
