import type { OpaqueColorValue } from 'react-native';
import type { IconName } from '../icon-map';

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
  /** The Climb later list's own rows: runs in place of the shared row, which could also save. */
  onRemoveFromClimbLater?: () => void;
  /** The climber's own logs that the row stands for: a video added from its menu goes on one of them. */
  logUuids?: readonly string[];
};

/** What only the player's ⋯ is given. */
export type ClimbPlayerActions = {
  /**
   * The player's own Climb later tap, for its ⋯ row. A save anywhere else speaks
   * in a toast, which iOS draws behind the player.
   */
  onToggleClimbLater?: () => void;
  /**
   * When provided, adds the player-only Mirror row. The play drawer passes it
   * while its bar has no mirror button showing; nothing else mirrors a climb.
   */
  mirrorControl?: ClimbActionsMirrorControl;
  /**
   * When provided, adds the player-only "Change angle" row, which runs this. The
   * play drawer passes its own angle-sheet opener while its bar has no angle pill
   * showing, so the sheet presents above `/play`.
   */
  onOpenAngle?: () => void;
};

export type ClimbActionItem = {
  id: ClimbActionId;
  /** Already-translated label. */
  title: string;
  /** App icon name — also the source of the iOS SF Symbol via `iconMap[icon].ios`. */
  icon: IconName;
  /** Resolved foreground colour (monochrome on Liquid Glass, semantic on Material).
   *  `string | OpaqueColorValue` because iOS system colours are PlatformColor. */
  color: string | OpaqueColorValue;
  /** Performs the action, then calls `onAfterAction`. */
  run: () => void;
};

/**
 * The surface the actions were opened from, reported as `source` on the events
 * this hook tracks. Omitted, each event keeps the long-press menu's historical
 * source (`climb_actions_menu`, `mobile_climb_actions`, `climb_actions`).
 */
export type ClimbActionsAnalyticsSource = 'play_drawer_menu' | 'mini_player_menu';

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
