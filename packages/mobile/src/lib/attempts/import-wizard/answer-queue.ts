import type { CheckPass } from '../check-questions/types';

/** `dropped`: nothing of it was written, because an answer that it was built on had failed. */
export type AnswerOutcome = 'landed' | 'failed' | 'dropped';

export type AnswerStep = {
  /** The videos it is about. A later step about one of them was built on this one, and goes with it. */
  about?: readonly string[];
  /** What it does to the pass. It is worked out again when an earlier step failed, so it never replaces the pass. */
  change?: (pass: CheckPass) => CheckPass;
  /** Gets the pass with only what landed, and this step. */
  write?: (pass: CheckPass) => Promise<void>;
};

/** The steps after this one about the same videos, and those about the videos of these. */
function builtOn(failed: AnswerStep, steps: readonly AnswerStep[]): AnswerStep[] {
  const lost = new Set(failed.about);
  return steps.filter((step) => {
    const isLost = step !== failed && !!step.about?.some((id) => lost.has(id));
    if (isLost) {
      step.about?.forEach((id) => lost.add(id));
    }
    return isLost;
  });
}

/**
 * The answers of one run, written one after the other. `pass` is ahead of the library: it has every answer at once,
 * so the next question is there without a wait. A step that fails takes back itself and those that were built on it, and
 * nothing else. `send` never gets an answer before its write landed.
 */
export function createAnswerQueue(from: CheckPass, send: (landed: CheckPass) => void) {
  const listeners = new Set<() => void>();
  let landed = from;
  let newest = from;
  let steps: readonly AnswerStep[] = [];
  let isAtWork = false;
  const settled = new Map<AnswerStep, (outcome: AnswerOutcome) => void>();
  const settle = (step: AnswerStep, outcome: AnswerOutcome) => {
    settled.get(step)?.(outcome);
    settled.delete(step);
  };
  const after = (pass: CheckPass, { change }: AnswerStep) => change?.(pass) ?? pass;
  const put = (next: readonly AnswerStep[]) => {
    steps = next;
    newest = steps.reduce(after, landed);
    listeners.forEach((listener) => listener());
  };

  async function work() {
    isAtWork = true;
    for (let [step] = steps; step; [step] = steps) {
      const done = step;
      const next = after(landed, done);
      let isIn = true;
      try {
        // Without a write there is nothing to wait for, and the pass goes out with the tap.
        if (done.write) {
          await done.write(next);
        }
      } catch {
        isIn = false;
      }
      if (isIn) {
        landed = next;
      }
      const dropped = isIn ? [] : builtOn(done, steps);
      put(steps.filter((one) => one !== done && !dropped.includes(one)));
      if (isIn && done.change) {
        send(landed);
      }
      settle(done, isIn ? 'landed' : 'failed');
      dropped.forEach((one) => settle(one, 'dropped'));
    }
    isAtWork = false;
  }

  return {
    /** Answers what became of it. It never rejects. */
    give: (step: AnswerStep): Promise<AnswerOutcome> => {
      const outcome = new Promise<AnswerOutcome>((resolve) => {
        settled.set(step, resolve);
      });
      put([...steps, step]);
      if (!isAtWork) {
        void work();
      }
      return outcome;
    },
    /** With the answers that are still being written. */
    pass: () => newest,
    landed: () => landed,
    isBusy: () => steps.length > 0,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type AnswerQueue = ReturnType<typeof createAnswerQueue>;

const sum = (one: ReadonlySet<string>, other: ReadonlySet<string>) => new Set([...one, ...other]);
const sumOfSets = (one: CheckPass['answered'], other: CheckPass['answered']) => {
  const all = new Map(one);
  other.forEach((ids, key) => all.set(key, sum(all.get(key) ?? new Set(), ids)));
  return all;
};

/** What `after` has and `before` hasn't. An answer only ever adds to a pass. */
function addedBy(before: CheckPass, after: CheckPass): CheckPass {
  const newIn = (had: ReadonlySet<string> | undefined, has: ReadonlySet<string>) =>
    new Set([...has].filter((id) => !had?.has(id)));
  const newInSets = (had: CheckPass['answered'], has: CheckPass['answered']) =>
    new Map([...has].map(([key, ids]) => [key, newIn(had.get(key), ids)] as const).filter(([, ids]) => ids.size));
  return {
    answered: newInSets(before.answered, after.answered),
    skipped: newIn(before.skipped, after.skipped),
    leftOut: newIn(before.leftOut, after.leftOut),
    answeredCards: newInSets(before.answeredCards, after.answeredCards),
  };
}

/** What one answer added, for any other pass. */
export function additionOf(before: CheckPass, after: CheckPass): (pass: CheckPass) => CheckPass {
  const added = addedBy(before, after);
  return (pass) => ({
    answered: sumOfSets(pass.answered, added.answered),
    skipped: sum(pass.skipped, added.skipped),
    leftOut: sum(pass.leftOut, added.leftOut),
    answeredCards: sumOfSets(pass.answeredCards, added.answeredCards),
  });
}

/** Any other pass without what one answer added: Undo of that answer. */
export function takingAway(before: CheckPass, after: CheckPass): (pass: CheckPass) => CheckPass {
  const added = addedBy(before, after);
  const less = (one: ReadonlySet<string>, gone: ReadonlySet<string> | undefined) =>
    new Set([...one].filter((id) => !gone?.has(id)));
  const lessSets = (one: CheckPass['answered'], gone: CheckPass['answered']) =>
    new Map([...one].map(([key, ids]) => [key, less(ids, gone.get(key))] as const).filter(([, ids]) => ids.size));
  return (pass) => ({
    answered: lessSets(pass.answered, added.answered),
    skipped: less(pass.skipped, added.skipped),
    leftOut: less(pass.leftOut, added.leftOut),
    answeredCards: lessSets(pass.answeredCards, added.answeredCards),
  });
}
