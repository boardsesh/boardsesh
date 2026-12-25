// How many of the app's own dialogs (`useConfirm`, `useChoose`) are waiting for
// an answer. For something that puts itself on screen and must not land on one.
//
// A direct `Alert.alert` is not here: React Native does not say when one is up.

let openCount = 0;

/** Counts the dialog until its answer comes, and hands the answer on. */
export function trackOpenDialog<TAnswer>(answer: Promise<TAnswer>): Promise<TAnswer> {
  openCount += 1;
  const close = () => {
    openCount -= 1;
  };
  void answer.then(close, close);
  return answer;
}

export const isAnyDialogOpen = (): boolean => openCount > 0;
