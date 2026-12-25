import { useCallback, useEffect, useRef, useState } from 'react';

/** `changed`: something came in while they decided, so the card has news. */
export type ReviewState = 'idle' | 'working' | 'changed' | 'failed';

const NO_STATES: ReadonlyMap<string, ReviewState> = new Map();

const stateAfter = (trouble: string | null): ReviewState =>
  trouble === 'changed' || trouble === 'failed' ? trouble : 'idle';

/** How far the decision on each card of a queue is. A card takes one at a time. */
export function useQueueDecisions() {
  const [states, setStates] = useState(NO_STATES);
  const busy = useRef(new Set<string>());
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const setState = useCallback(
    (id: string, state: ReviewState) => setStates((before) => new Map(before).set(id, state)),
    [],
  );
  /** `work` resolves why it did not go through, or null. `after` runs with that, unless the page was closed. */
  const run = useCallback(
    async <Trouble extends string>(
      id: string,
      work: () => Promise<Trouble | null>,
      after: (trouble: Trouble | null) => void,
    ) => {
      if (busy.current.has(id)) {
        return;
      }
      busy.current.add(id);
      setState(id, 'working');
      const trouble = await work();
      busy.current.delete(id);
      if (!isOpen.current) {
        return;
      }
      setState(id, stateAfter(trouble));
      after(trouble);
    },
    [setState],
  );
  /** Takes back what a card says about the last try. */
  const forget = useCallback((id: string) => setState(id, 'idle'), [setState]);
  return { states, run, forget };
}
