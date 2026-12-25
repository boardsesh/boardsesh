import type { MutableRefObject, ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { ReadyBoardArtSnapshot, ReadyBoardArtSource } from '../lib/board-render/ready-board-art';
import type { ClimbActionsTarget } from '../providers/drawer-host-provider';
import type { WindowAnchorPoint } from './navigation/AnchoredPopover.types';

export type ClimbListRowRenderContentArgs = {
  readyBoardArtRef?: MutableRefObject<ReadyBoardArtSource | null>;
  climb: Climb;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

export type ClimbListRowProps = {
  climb: Climb;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  onPress?: (climb: Climb, readyBoardArt?: ReadyBoardArtSnapshot) => void;
  /** Right swipe: put the climb at the top of Up next (the menu's Play next). */
  onPlayNext?: (climb: Climb) => void;
  onOpenPlaylist?: (climb: Climb, anchor?: WindowAnchorPoint) => void;
  onOpenActions?: (climb: Climb) => ClimbActionsTarget | null | undefined;
  selected?: boolean;
  unsupported?: boolean;
  renderContent?: (args: ClimbListRowRenderContentArgs) => ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  contentRowStyle?: StyleProp<ViewStyle>;
  /** Use the lifted iOS menu without painting a native trigger background. */
  liftedMenu?: boolean;
  /** A line of its own under the default content ("Saved at 40°"). */
  detailText?: string;
  separatorStyle?: StyleProp<ViewStyle>;
  showSeparator?: boolean;
  /**
   * The row is a cell of a FlashList grid (the two-column Climbs list). The grid
   * gives the shorter cell of a row the taller one's height as a minimum, so the
   * row grows to fill it: the highlight and the touch area reach the cell's
   * bottom, and the separator sits on it, level with its neighbour's.
   */
  fillCell?: boolean;
  /**
   * Show the playlist-membership tag row in the default content layout. Only the
   * main filtered climb list opts in; the content still needs the user setting,
   * and the tags their fetched data. Ignored when `renderContent` supplies a
   * custom layout.
   */
  showPlaylistChips?: boolean;
  showProgress?: boolean;
  /**
   * Show the favourite heart beside the ascent status in the default content
   * layout. Only the main filtered climb list opts in — it's the surface that
   * feeds `favoritesStore` with its visible UUIDs. Ignored when `renderContent`
   * supplies a custom layout.
   */
  showFavorite?: boolean;
  /**
   * Let this surface show a trailing ⋮ button that opens the row's menu on tap
   * — a visible, discoverable entry point beside the long-press. Only the climbs
   * list opts in; other surfaces keep long-press only. The button also needs the
   * climber's "Show quick-actions button" setting (on by default), which the row
   * reads itself so a toggle never rebuilds the list's `renderItem`. No-op
   * without `onOpenActions`.
   */
  showMoreButton?: boolean;
  /**
   * Override the interactive content row's testID. Defaults to 'climb-row' (what
   * the main climbs list anchors on); the board sheet's wall-history rows pass
   * 'board-sheet-climb-row' so a Maestro flow can anchor there without matching
   * an unrelated climb list on the same screen.
   */
  testID?: string;
  /** Open the lifted actions menu after the row has laid out. */
  openMenuRequest?: string;
  onMenuPresented?: () => void;
};
