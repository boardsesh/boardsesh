import type { Climb, QueueAddPlacement } from '@boardsesh/queue';
import type { BoardName, Climb as SchemaClimb } from '@boardsesh/shared-schema';
import type { ReactNode } from 'react';
import type { ReadyBoardArtSnapshot } from '../../lib/board-render/ready-board-art';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import type { PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import type { PlaylistBoardBanner, PlaylistRenderBoard } from '../../lib/playlists/use-playlist-render-board';
import type { ClimbListRowRenderContentArgs } from '../climb-list-row-types';
import type { IconName } from '../icon-map';
import type { PlaylistPageStamp } from './PlaylistPageHeader';

/** Optional richer empty state (Material branch only). When omitted, the
 *  Material branch falls back to the same generic icon + `emptyMessage` the
 *  glass branch uses, so a list without one keeps its copy. */
export type PlaylistDetailEmptyState = {
  /** Semantic icon name (e.g. `saved` on Climb later). */
  icon: IconName;
  /** Headline (already translated). */
  title: string;
  /** Supporting line under the headline (already translated). */
  supporting?: string;
  /** Draw `supporting` in the Liquid Glass look too, which leaves it out by default. */
  supportingOnGlass?: boolean;
};

/** Optional CTA button under the empty state, shown in both variants. */
export type PlaylistDetailEmptyAction = {
  /** Already-translated button label. */
  label: string;
  /** Leading icon on the button. */
  icon?: IconName;
  onPress: () => void;
};

export type PlaylistDetailHero = {
  name: string;
  /** Undefined while unknown (the first load failed): the count is then left out, where 0 says "0 climbs". */
  climbCount: number | undefined;
  /** Already translated: replaces the "14 climbs" count (My climbs: "8 climbs · 3 drafts"). */
  countLabel?: string;
  /** The saved colour. Never drawn as it is: the cover and the page's wash tame it. */
  color?: string;
  /**
   * The playlist's uuid (`smart:TYPE` for a smart list), so the cover and the
   * wash take the colour its Discover cover has: tamed in OKLCH, and a palette
   * colour for a grey one (`@boardsesh/playlist-covers`). Defaults to the name.
   */
  coverId?: string;
  icon?: string;
  /**
   * The climbs the cover may draw, best first (`usePlaylistDetailCover`): it
   * draws the first that renders. None: the colour cover with the emoji.
   */
  coverCandidates?: readonly PlaylistCoverRender[];
  /** No cover climb yet because the first page is loading: the cover's ground, not the colour cover. */
  coverPending?: boolean;
  /** The grade band the cover prints (`playlistCoverGradeProps`). None: the colour cover with the emoji. */
  coverGrade?: PlaylistCoverGradeProps;
  /** Playlist description, shown under the muted line. */
  description?: string;
  /** Secondary line under the description (e.g. the smart-playlist creator). */
  subtitle?: string;
  /** Already-translated "Saved by N climbers" (public playlists, hidden at 0): the muted line's second half. */
  savedLabel?: string;
  /**
   * The stamp a graded list's page header prints under the range
   * (`playlistStampProps`): the creator's face and name on someone else's
   * list, the save count on a public one. When it shows the creator, the
   * creator row goes; when it shows the count, the muted line drops "Saved by".
   */
  stamp?: PlaylistPageStamp;
};

/** The ≡ filter button in the header: what it shows and what it opens. */
export type PlaylistDetailFilterAction = {
  activeCount: number;
  onPress: () => void;
};

/**
 * A list of single climbs from any board (Climb later). Its rows for another
 * board are as live as the rest, where a playlist dims them: each opens on its
 * own board, and has a menu to take it off with.
 */
export type PlaylistEntryRows = {
  /** The line under a climb, already translated. `fits`: it is drawn on the active board. */
  detailText: (climb: Climb, row: { board: PlaylistRenderBoard; fits: boolean }) => string | undefined;
  /** In the row's menu, and a button on a climb that cannot be drawn. */
  onRemove: (climb: Climb) => void;
};

export type PlaylistDetailViewProps = {
  hero: PlaylistDetailHero;
  climbs: Climb[];
  /** Preferred active board for climb rows. Compatible rows render against it;
   *  incompatible rows resolve their own board config and are dimmed. */
  renderBoard: PlaylistRenderBoard | null;
  entryRows?: PlaylistEntryRows;
  /** Set when the playlist belongs to a board other than the active one (or
   *  there is no active board). A switch-board banner shows above the list and
   *  activate-all is disabled; row taps still open the drawer so it can explain
   *  incompatibility. */
  boardBanner?: PlaylistBoardBanner | null;
  /** True while the first page loads (hero still renders; list shows a spinner). */
  isLoading: boolean;
  /** True while a subsequent page loads (trailing spinner). */
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => void;
  /**
   * Select a climb using the current lighting preference. The header's Play
   * button selects the first row through the same callback.
   */
  onActivateClimb: (climb: Climb, readyBoardArt?: ReadyBoardArtSnapshot) => void;
  /** Already-resolved empty-list copy (callers translate with a static key). */
  emptyMessage: string;
  /** An unavailable climb source keeps the hero while explaining the gap. */
  unavailableContent?: ReactNode;
  /**
   * The empty state's icon in both looks, when the list is empty for a reason
   * other than having no climbs (filtered to nothing, a failed load). Defaults to
   * the playlist icon; Material's `emptyState.icon` still wins there.
   */
  emptyIcon?: IconName;
  /** Richer Material-branch empty state (e.g. Climb later's prompt).
   *  Glass branch ignores this and keeps `emptyMessage`. */
  emptyState?: PlaylistDetailEmptyState;
  /** Optional CTA under the empty state (e.g. "Add climbs" on an owner's empty
   *  playlist). Rendered in BOTH variants; omit for a message-only empty state. */
  emptyAction?: PlaylistDetailEmptyAction;
  /** Top-right controls (follow / pin / more), given the current collapse state
   *  so a control can swap to its compact icon form once the colour header bar
   *  takes over. On Liquid Glass they are the native header's trailing item, next
   *  to its own back button; on Material they sit in the in-body app bar. Absent
   *  here = a back-only bar. */
  actions?: (collapsed: boolean) => ReactNode;
  /** Pull to refresh (HIG Refresh content controls). Refetch everything the
   *  screen shows; the spinner stays until the returned promise settles. Omit to
   *  turn pull-to-refresh off. */
  onRefresh?: () => unknown;
  /** Owner edit mode: rows swap to the reorder/remove treatment, tap-to-activate
   *  is disabled, and pagination is paused (the host passes a frozen list). */
  editMode?: boolean;
  /** Move a climb to a new 0-based index in the (loaded) list. */
  onReorderClimb?: (climbUuid: string, newIndex: number) => void;
  /** Remove a climb from the playlist (the host confirms + mutates). */
  onRemoveClimb?: (climbUuid: string) => void;
  /** In edit mode, a cog next to the playlist name opens the edit-details sheet. */
  onEditDetails?: () => void;
  /** Extra content rendered inside `ListHeaderComponent`, below the hero and the
   *  board-mismatch banner. Stays inside the existing FlashList header so no
   *  second scroll container is introduced. */
  headerSlot?: ReactNode;
  /** "by Sam" for someone else's playlist: under the title, above the muted
   *  line, in both variants (#8387). */
  creatorSlot?: ReactNode;
  /** A card for the owner right under the hero, above the filters: the one-time
   *  "Share it?" ask on a private playlist (#8387). Never over the climbs. */
  noticeSlot?: ReactNode;
  /** Shown under the last row once every page has loaded (the list's own
   *  spinner wins while a page loads): the "More by" shelf (#8387). */
  footerSlot?: ReactNode;
  /** Play next / Play last for the whole playlist: put every climb in it at the
   *  top or the bottom of Up next, without clearing anything or moving the
   *  current climb. Omit to hide the rows — the callers withhold it when there is
   *  no active board, so "no board picked" collapses into "no rows" instead of
   *  controls that can only report an empty fetch. */
  onQueueAll?: (placement: QueueAddPlacement) => void;
  /** Which of the two is in flight (spinner in that row's trailing slot), or null. */
  pendingQueueAll?: QueueAddPlacement | null;
  /** "Play 12 next": how many a filtered playlist would add. Omit for the plain labels. */
  addToQueueCount?: number;
  /**
   * The playlist's filter chrome (chip row, tokens, status line), placed right
   * under the hero and outside its measured view, so the collapse point stays
   * the hero's edge. Smart playlists leave it out.
   */
  filterBar?: ReactNode;
  /**
   * The header's ≡ filter button. Liquid Glass shows it once the filter bar has
   * scrolled under the header; Material keeps it in the app bar. Never in edit
   * mode. Omit, or pass null, for no button.
   */
  filterAction?: PlaylistDetailFilterAction | null;
  /**
   * Changes whenever new rows replace the list (a new sort or filter). A list
   * scrolled past the hero then jumps back to just above the rows, so the
   * climber lands on the top of the new order rather than mid-list.
   */
  scrollResetKey?: string | null;
  /**
   * Rows that open something instead of playing (My climbs › Drafts opens the
   * creator). Set, a row tap calls this with the climb and the board its row is
   * drawn on, rows show their ⋯ button, and the queue's "last up" highlight
   * gives way to `highlightClimbUuid`. The header's Play and the swipe to Play
   * next still play.
   */
  onPressClimb?: (climb: SchemaClimb, board: PlaylistRowBoard) => void;
  /** Custom row body (`ClimbListRow`'s `renderContent`). Must be stable: a new function re-renders every row. */
  renderRowContent?: (args: ClimbListRowRenderContentArgs) => ReactNode;
  /** With `onPressClimb`: the row drawn as selected (a just-saved draft). */
  highlightClimbUuid?: string | null;
  /**
   * With `onPressClimb`: a row that cannot be drawn on any board gets a delete
   * button, so a climb that cannot open is never stuck in the list.
   */
  onDeleteUnrenderableClimb?: (climb: Climb) => void;
};

/** The board a playlist row is drawn on. */
export type PlaylistRowBoard = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};
