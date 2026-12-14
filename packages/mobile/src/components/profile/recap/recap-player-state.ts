// Where the recap story is: the page on screen, how far the climber got, and whether a
// long-press holds it. Pure, so the player's rules are tested without a renderer.

export type RecapPlayerState = {
  index: number;
  pageCount: number;
  /** Pages seen so far: the furthest page reached, plus one. */
  viewed: number;
  /** True once the closing page has been on screen. */
  completed: boolean;
  /** A long-press is holding the page. */
  held: boolean;
  /** Changes whenever the page's clock starts over: a new page, or Back on the first. */
  pageGeneration: number;
};

export type RecapPlayerAction =
  /** A tap on the right, or the next action. Does nothing on the last page. */
  | { type: 'next' }
  /** A tap on the left, or the previous action. On the first page it starts the page over. */
  | { type: 'back' }
  /** The page's time ran out. Moves on like `next`; the last page stays. */
  | { type: 'pageEnded' }
  | { type: 'hold' }
  | { type: 'release' };

export function initialRecapPlayerState({
  pageCount,
  initialIndex = 0,
}: {
  pageCount: number;
  initialIndex?: number;
}): RecapPlayerState {
  const index = Math.max(0, Math.min(initialIndex, pageCount - 1));
  return {
    index,
    pageCount,
    viewed: pageCount === 0 ? 0 : index + 1,
    completed: pageCount > 0 && index === pageCount - 1,
    held: false,
    pageGeneration: 0,
  };
}

function goTo(state: RecapPlayerState, index: number): RecapPlayerState {
  return {
    ...state,
    index,
    viewed: Math.max(state.viewed, index + 1),
    completed: state.completed || index === state.pageCount - 1,
    pageGeneration: state.pageGeneration + 1,
  };
}

export function recapPlayerReducer(state: RecapPlayerState, action: RecapPlayerAction): RecapPlayerState {
  switch (action.type) {
    case 'next':
    case 'pageEnded':
      return state.index < state.pageCount - 1 ? goTo(state, state.index + 1) : state;
    case 'back':
      if (state.index > 0) {
        return goTo(state, state.index - 1);
      }
      return { ...state, pageGeneration: state.pageGeneration + 1 };
    case 'hold':
      return state.held ? state : { ...state, held: true };
    case 'release':
      return state.held ? { ...state, held: false } : state;
  }
}
