import { useCallback, useMemo, useRef, useState } from 'react';
import { claimGymPicksLivePrompt } from '../../lib/gym-picks/gym-picks-live-prompt';

export type FirstPickLivePrompt = {
  /** Draw the "Your picks are live" card now. */
  visible: boolean;
  /** Call on every add, with how many picks the list had before it. */
  noteAdd: (pickCountBefore: number) => void;
  /** Call with the server's list after every save that succeeded. */
  onSaved: (savedPicks: readonly unknown[]) => void;
  close: () => void;
};

/**
 * When the "Your picks are live" card shows: after the first save that puts a
 * pick on a gym that had none, once per gym per phone (`claimGymPicksLivePrompt`).
 *
 * - An add to an empty list arms it. The first save that then succeeds with
 *   picks in it fires it, however many adds were queued behind that one: the
 *   editor calls `onSaved` from the mutation itself, which runs for every save,
 *   not from one `mutate` call, whose callback only the last call gets.
 * - A failed save fires nothing and leaves it armed, so the claim is not spent.
 * - A gym nobody else can open (`shareable` false) disarms without spending
 *   the claim: the card's Share and poster need the public page.
 * - With the list back to no picks the card closes, and it never comes back for
 *   that gym, because the claim is already spent.
 */
export function useFirstPickLivePrompt({
  gymUuid,
  shareable,
  rowCount,
}: {
  gymUuid: string;
  shareable: boolean;
  rowCount: number;
}): FirstPickLivePrompt {
  const armedRef = useRef(false);
  // Read when a save lands, which can be renders after the add.
  const shareableRef = useRef(shareable);
  shareableRef.current = shareable;
  const [open, setOpen] = useState(false);
  // The list emptied: close for good rather than reappear on the next add.
  if (open && rowCount === 0) {
    setOpen(false);
  }

  const noteAdd = useCallback((pickCountBefore: number) => {
    if (pickCountBefore === 0) {
      armedRef.current = true;
    }
  }, []);
  const onSaved = useCallback(
    (savedPicks: readonly unknown[]) => {
      if (!armedRef.current || savedPicks.length === 0) {
        return;
      }
      armedRef.current = false;
      if (shareableRef.current && claimGymPicksLivePrompt(gymUuid)) {
        setOpen(true);
      }
    },
    [gymUuid],
  );
  const close = useCallback(() => setOpen(false), []);
  const visible = open && rowCount > 0;
  return useMemo(() => ({ visible, noteAdd, onSaved, close }), [visible, noteAdd, onSaved, close]);
}
