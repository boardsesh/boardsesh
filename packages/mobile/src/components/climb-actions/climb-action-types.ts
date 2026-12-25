export type ClimbActionId =
  | 'queue'
  | 'openQueue'
  | 'playNext'
  | 'replayFromHere'
  | 'mirror'
  | 'angle'
  | 'playlist'
  | 'favorite'
  | 'climbLater'
  | 'tick'
  | 'editEntry'
  | 'betaVideo'
  | 'edit'
  | 'fork'
  | 'viewOptions'
  | 'share'
  | 'openInApp'
  | 'report'
  | 'delete';

/** Menu rows only the list a climb was opened from can offer: each shows when its callback is given. */
export type ClimbListEntryActions = {
  /** Logbook rows: "Edit entry" opens the tick editor. */
  onEditEntry?: () => void;
  /** Climb later rows: "Remove from Climb later". The list shows the Undo. */
  onRemoveFromClimbLater?: () => void;
};
