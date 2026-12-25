// Controls a surface already owns, handed to `useClimbActions` for its menu rows.

/**
 * A favourite the caller already owns. The player's heart keeps an optimistic
 * override over the server's answer; a menu row reading the server alone would
 * show the opposite state for the second after a tap, and a tap there would
 * leave the heart beside it stale.
 */
export type ClimbActionsFavoriteControl = {
  isFavorited: boolean;
  /** Runs instead of the hook's own mutation. The caller tracks the toggle. */
  onToggle: () => void;
};

/** The player's mirror toggle, for its ⋯ row while the bar's button is switched off. */
export type ClimbActionsMirrorControl = {
  isMirrored: boolean;
  /** The same toggle the bar's button runs, shared-session orientation included. */
  onToggle: () => void;
};
