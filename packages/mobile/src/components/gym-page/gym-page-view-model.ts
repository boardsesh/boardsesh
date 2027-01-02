// What the app's gym page shows, decided from the gym, its boards and who is
// looking. Pure, so every viewer-by-listing-state combination is a table in
// the tests rather than a render. The screen maps the kinds below to copy;
// nothing here is a string a climber reads.
//
// Spec: the gym page in the gym governance design (docs/product/gym-board-governance.md).

import type { Gym, GymListingState, MyGymClaim } from '@boardsesh/shared-schema';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import type { GymPageWifi } from './GymPageWifi';
import type { GymPicksSection } from './gym-picks-section';
import { isShareableGym } from '../../lib/gym-shareable';
import { present } from './gym-page-links';

export {
  gymEmailUrl,
  gymMapsUrl,
  gymPhoneUrl,
  gymWebsiteLabel,
  gymWebsiteUrl,
  isGymPageExternalUrl,
} from './gym-page-links';

/**
 * Whether we know who is looking: signed out, or signed in with an id. Reads
 * that differ per viewer (the page-view event, the gym's picks) wait for it, so
 * a signed-in climber is not first read as nobody and then read again.
 */
export function isGymViewerResolved(authLoading: boolean, isAuthenticated: boolean, viewerId: string | undefined) {
  return !authLoading && (!isAuthenticated || viewerId !== undefined);
}

/**
 * Who is looking, as the gym page and its analytics see them.
 *
 * - `owner`, `admin`, `editor`: the gym's staff (owner by `ownerId`; the server
 *   reports an owner's `myRole` as `admin`, so ownership is read first).
 * - `moderator`: can edit the gym without being its staff (a community leader
 *   for one of its board types, or our team).
 * - `member`: a social gym role with no powers; sees what a climber sees.
 * - `climber`: anyone else who is signed in.
 * - `signed_out`: no session.
 */
export type GymViewerRole = 'signed_out' | 'climber' | 'member' | 'moderator' | 'editor' | 'admin' | 'owner';

/** The gym's own staff: the people the run-by pill says "you" to. */
export type GymStaffRole = 'owner' | 'admin' | 'editor';

export type GymPageViewer = {
  isAuthenticated: boolean;
  /** The signed-in climber's id; undefined while it resolves or with no session. */
  userId: string | undefined;
  /** False while the auth provider is still restoring the session; `isAuthenticated` is not yet a fact. Defaults to true. */
  authResolved?: boolean;
};

/** The run-by pill under the gym's name. Staff see their own role instead of the listing state. */
export type GymRunByPill = 'runByGym' | 'climberListed' | 'unclaimed' | 'youOwner' | 'youAdmin' | 'youEditor';

/** The one line beside the pill that says who keeps the page up to date. */
export type GymRunByLine =
  | { kind: 'staff' }
  | { kind: 'climber'; name: string | null }
  | { kind: 'unclaimed' }
  | { kind: 'none' };

/**
 * The claim card at the foot of the page.
 * - `claim`: Run this gym? and the Claim this gym button.
 * - `signIn`: the same card for a signed-out viewer; the button logs in first.
 * - `pending`: the viewer's claim is with our team.
 * - `denied`: the viewer came from a "we couldn't confirm" notice; the card says
 *   so and offers the claim again.
 * - `deniedClosed`: the same notice on a gym the viewer can no longer claim
 *   (its staff run it now): the sentence, no button.
 * - `hidden`: staff, a gym already run by its staff, or a private gym.
 */
export type GymClaimCard = 'claim' | 'signIn' | 'pending' | 'denied' | 'deniedClosed' | 'hidden';

/** "Start here" for staff who have just started running the gym. At most three rows. */
export type GymStartRow = 'boards' | 'hours' | 'tv';

/**
 * "Get climbers here": share the page, print its QR poster, the "New here?"
 * lists, and the docs guide on getting climbers to the page.
 */
export type GymShareTool = 'share' | 'poster' | 'picks' | 'guide';

/** "Run your gym": the notice, guest Wi-Fi, details and analytics in the app, board and TV management on the website. */
export type GymRunTool = 'notice' | 'guestWifi' | 'editDetails' | 'nearbyBoards' | 'kiosks' | 'insights';

/** Every row of the two staff groups; one handler takes them all. */
export type GymStaffTool = GymShareTool | GymRunTool;

/** Info rows, each only when the gym has set it. */
export type GymInfoRow = 'hours' | 'website' | 'phone' | 'email';

export type GymPageViewModel = {
  viewerRole: GymViewerRole;
  staffRole: GymStaffRole | null;
  pill: GymRunByPill;
  /** Positive for a gym its staff run (and for staff themselves); neutral otherwise. */
  pillTone: 'positive' | 'neutral';
  runByLine: GymRunByLine;
  /** "Run this gym? Claim it" under the pill. Same rule as the claim card, minus a pending claim. */
  inlineClaim: boolean;
  claimCard: GymClaimCard;
  startHere: readonly GymStartRow[];
  /** "Get climbers here", for anyone who can edit the gym. */
  shareTools: readonly GymShareTool[];
  /** "Run your gym", for the same viewers. */
  staffTools: readonly GymRunTool[];
  info: readonly GymInfoRow[];
  /** Follow and Unfollow need an account. */
  canFollow: boolean;
};

/** The gym fields the page decides from. A `Pick` so tests can build one without the whole entity. */
export type GymPageGym = Pick<
  Gym,
  | 'ownerId'
  | 'ownerDisplayName'
  | 'myRole'
  | 'canEdit'
  | 'canClaim'
  | 'isPublic'
  | 'slug'
  | 'listingState'
  | 'hours'
  | 'website'
  | 'contactPhone'
  | 'contactEmail'
>;

export function gymViewerRole(gym: GymPageGym, viewer: GymPageViewer): GymViewerRole {
  if (!viewer.isAuthenticated) {
    return 'signed_out';
  }
  if (viewer.userId !== undefined && gym.ownerId === viewer.userId) {
    return 'owner';
  }
  if (gym.myRole === 'admin') {
    return 'admin';
  }
  if (gym.myRole === 'editor') {
    return 'editor';
  }
  if (gym.canEdit) {
    return 'moderator';
  }
  if (gym.myRole === 'member') {
    return 'member';
  }
  return 'climber';
}

function staffRoleOf(role: GymViewerRole): GymStaffRole | null {
  return role === 'owner' || role === 'admin' || role === 'editor' ? role : null;
}

const STAFF_PILLS: Record<GymStaffRole, GymRunByPill> = {
  owner: 'youOwner',
  admin: 'youAdmin',
  editor: 'youEditor',
};

const LISTING_PILLS: Record<GymListingState, GymRunByPill> = {
  RUN_BY_GYM: 'runByGym',
  CLIMBER_LISTED: 'climberListed',
  UNCLAIMED: 'unclaimed',
};

function runByLineFor(gym: GymPageGym): GymRunByLine {
  switch (gym.listingState) {
    case 'RUN_BY_GYM':
      return { kind: 'staff' };
    case 'CLIMBER_LISTED':
      // The server sends no name for an owner whose activity the viewer can't see.
      return { kind: 'climber', name: present(gym.ownerDisplayName) ? (gym.ownerDisplayName ?? null) : null };
    case 'UNCLAIMED':
      return { kind: 'unclaimed' };
  }
}

/**
 * The claim card. On a gym its staff run, the claim stays hidden for everyone:
 * an ownership dispute goes through Report a problem. A private gym has no
 * public listing to claim. Signed out, `canClaim` is always false (the server
 * needs an account to answer it), so the card offers a log-in instead.
 */
function claimCardFor(
  gym: GymPageGym,
  viewerRole: GymViewerRole,
  staffRole: GymStaffRole | null,
  pendingClaim: MyGymClaim | null,
  claimDenied: boolean,
): GymClaimCard {
  if (staffRole !== null || viewerRole === 'moderator') {
    return 'hidden';
  }
  if (!gym.isPublic) {
    return 'hidden';
  }
  // The denial notice is the claimant's own: it means nothing signed out.
  if (viewerRole !== 'signed_out') {
    // A claim filed since the denial is the newer fact.
    if (pendingClaim !== null) {
      return gym.listingState === 'RUN_BY_GYM' ? 'hidden' : 'pending';
    }
    if (claimDenied) {
      return gym.canClaim && gym.listingState !== 'RUN_BY_GYM' ? 'denied' : 'deniedClosed';
    }
  }
  if (gym.listingState === 'RUN_BY_GYM') {
    return 'hidden';
  }
  if (viewerRole === 'signed_out') {
    return 'signIn';
  }
  return gym.canClaim ? 'claim' : 'hidden';
}

/**
 * "Start here" is for the gym's own staff until the listing looks set up. The
 * one step the app can see being done is the opening hours, so the group shows
 * while the gym has none, and leaves once they are in. Checking the boards and
 * the TV have no done state the app can read.
 */
function startHereFor(gym: GymPageGym, staffRole: GymStaffRole | null): readonly GymStartRow[] {
  if (staffRole === null || present(gym.hours)) {
    return [];
  }
  return gym.canEdit ? ['boards', 'hours', 'tv'] : ['boards', 'tv'];
}

/**
 * "Get climbers here" for anyone who can edit the gym: its staff, and a
 * community leader or our team. Share and the poster need a page others can
 * open (`isShareableGym`); the "New here?" row follows the picks editor's gate.
 */
function shareToolsFor(gym: GymPageGym, canEditPicks: boolean): readonly GymShareTool[] {
  if (!gym.canEdit) {
    return [];
  }
  return [
    ...(isShareableGym(gym) ? (['share', 'poster'] as const) : []),
    ...(canEditPicks ? (['picks'] as const) : []),
    'guide',
  ];
}

/**
 * "Run your gym" for the same viewers: details and analytics in the app, boards and TVs on the website. The notice
 * and the guest Wi-Fi are for the gym's own staff alone, so the server says who may save either.
 */
function staffToolsFor(gym: GymPageGym, { canPostNotice, canShareWifi }: GymPageViewOptions): readonly GymRunTool[] {
  if (!gym.canEdit) {
    return [];
  }
  return [
    ...(canPostNotice ? (['notice'] as const) : []),
    ...(canShareWifi ? (['guestWifi'] as const) : []),
    'editDetails',
    'nearbyBoards',
    'kiosks',
    'insights',
  ];
}

function infoFor(gym: GymPageGym): readonly GymInfoRow[] {
  const rows: GymInfoRow[] = [];
  if (present(gym.hours)) {
    rows.push('hours');
  }
  if (present(gym.website)) {
    rows.push('website');
  }
  if (present(gym.contactPhone)) {
    rows.push('phone');
  }
  if (present(gym.contactEmail)) {
    rows.push('email');
  }
  return rows;
}

export type GymPageViewOptions = {
  /** The page was opened from a `gym_claim_denied` notice (`?claim=denied`). */
  claimDenied?: boolean;
  /** The picks editor is open on this phone (`gym-picks-kill` off and `gym-picks` on). */
  canEditPicks?: boolean;
  /** They may put up the gym's notice (`Gym.viewerCanPostGymNotice`). */
  canPostNotice?: boolean;
  /** They may save the gym's guest Wi-Fi (`Gym.viewerCanShareGuestWifi`). */
  canShareWifi?: boolean;
};

export function deriveGymPageViewModel(
  gym: GymPageGym,
  viewer: GymPageViewer,
  pendingClaim: MyGymClaim | null = null,
  options: GymPageViewOptions = {},
): GymPageViewModel {
  const viewerRole = gymViewerRole(gym, viewer);
  const staffRole = staffRoleOf(viewerRole);
  // A session still being restored reads as signed out; don't flash the log-in card.
  const claimCard: GymClaimCard =
    viewer.authResolved === false
      ? 'hidden'
      : claimCardFor(gym, viewerRole, staffRole, pendingClaim, options.claimDenied === true);
  return {
    viewerRole,
    staffRole,
    pill: staffRole !== null ? STAFF_PILLS[staffRole] : LISTING_PILLS[gym.listingState],
    pillTone: staffRole !== null || gym.listingState === 'RUN_BY_GYM' ? 'positive' : 'neutral',
    // Staff are told their own role; the line about who runs the listing would only repeat it.
    runByLine: staffRole !== null ? { kind: 'none' } : runByLineFor(gym),
    inlineClaim: claimCard === 'claim' || claimCard === 'signIn',
    claimCard,
    startHere: startHereFor(gym, staffRole),
    shareTools: shareToolsFor(gym, options.canEditPicks === true),
    staffTools: staffToolsFor(gym, options),
    info: infoFor(gym),
    canFollow: viewer.isAuthenticated,
  };
}

/** A row's place in its inset group, for a list that draws each row as its own cell. */
export type GroupedCellPosition = 'only' | 'first' | 'middle' | 'last';

export function groupedCellPosition(index: number, count: number): GroupedCellPosition {
  if (count <= 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

/** Where the boards list stands. `error` keeps the rest of the page up. */
export type GymBoardsState = 'loading' | 'ready' | 'error';

/** Cached-roster placeholder rows are not the gym's list: the count waits for the server. */
export function gymBoardsState(query: {
  isError: boolean;
  isPending: boolean;
  isPlaceholderData: boolean;
}): GymBoardsState {
  if (query.isError) {
    return 'error';
  }
  return query.isPending || query.isPlaceholderData ? 'loading' : 'ready';
}

/**
 * One cell of the page's list, top to bottom. Every board is its own cell, so
 * a gym with forty walls scrolls like one with four (the mobile performance
 * checklist: virtualized, never a `.map()` in a ScrollView). The small fixed
 * groups (Start here, staff tools, info) are one cell each.
 */
export type GymPageItem<Board> =
  | { kind: 'top'; key: 'top' }
  | { kind: 'notice'; key: 'notice'; notice: GymNotice }
  | ({ kind: 'gym-picks'; key: 'gym-picks' } & GymPicksSection)
  | { kind: 'start'; key: 'start'; rows: readonly GymStartRow[] }
  | { kind: 'comps'; key: 'comps' }
  | { kind: 'wifi'; key: 'wifi'; wifi: GymPageWifi }
  | { kind: 'boardsHeader'; key: 'boardsHeader'; count: number | null }
  | { kind: 'board'; key: string; board: Board; position: GroupedCellPosition }
  | { kind: 'boardsLoading'; key: 'boardsLoading' }
  | { kind: 'boardsError'; key: 'boardsError' }
  | { kind: 'boardsEmpty'; key: 'boardsEmpty' }
  | { kind: 'staff'; key: 'staff'; shareTools: readonly GymShareTool[]; tools: readonly GymRunTool[] }
  | { kind: 'info'; key: 'info'; rows: readonly GymInfoRow[] }
  | { kind: 'claim'; key: 'claim'; card: Exclude<GymClaimCard, 'hidden'> }
  | { kind: 'report'; key: 'report' };

export type GymPageItemsInput<Board extends { key: string }> = {
  model: GymPageViewModel;
  boards: readonly Board[];
  boardsState: GymBoardsState;
  /** Whether Report a problem is wired (the hook seam returns an action). */
  canReport: boolean;
  /** What the gym's staff put up. */
  notice?: GymNotice | null;
  /** "New here?" (`gymPicksSectionFor`); null leaves it out. */
  picks?: GymPicksSection | null;
  /** The gym's guest network, when it shares one. */
  wifi?: GymPageWifi | null;
  /** The mobile `gym-comps` flag: the Comps shelf, which hides itself when it has nothing to say. */
  showComps?: boolean;
};

/** A denial the climber just tapped through to reads first, not under every board. */
function claimCardLeads(card: GymClaimCard): boolean {
  return card === 'denied' || card === 'deniedClosed';
}

/**
 * The page's cells in order: the top block, the gym's notice, New here?, Start here, the gym's Wi-Fi, Boards,
 * staff tools, info, the claim card, and Report a problem last, in its own group. A claim
 * denial moves the card up under the top block: the climber came for it.
 *
 * Boards already on screen stay on screen through a refetch that fails, so a
 * board list with rows never turns into the error line.
 */
export function buildGymPageItems<Board extends { key: string }>({
  model,
  boards,
  boardsState,
  canReport,
  notice = null,
  picks = null,
  wifi = null,
  showComps = false,
}: GymPageItemsInput<Board>): GymPageItem<Board>[] {
  const items: GymPageItem<Board>[] = [{ kind: 'top', key: 'top' }];
  const claimItem: GymPageItem<Board> | null =
    model.claimCard === 'hidden' ? null : { kind: 'claim', key: 'claim', card: model.claimCard };
  if (claimItem && claimCardLeads(model.claimCard)) {
    items.push(claimItem);
  }
  if (notice) {
    items.push({ kind: 'notice', key: 'notice', notice });
  }
  if (picks) {
    items.push({ kind: 'gym-picks', key: 'gym-picks', ...picks });
  }
  if (model.startHere.length > 0) {
    items.push({ kind: 'start', key: 'start', rows: model.startHere });
  }
  if (showComps) {
    items.push({ kind: 'comps', key: 'comps' });
  }
  if (wifi) {
    items.push({ kind: 'wifi', key: 'wifi', wifi });
  }

  const showRows = boards.length > 0;
  items.push({
    kind: 'boardsHeader',
    key: 'boardsHeader',
    // Rows from the cached roster are placeholders while 'loading': not the gym's count yet.
    count: boardsState !== 'loading' && (showRows || boardsState === 'ready') ? boards.length : null,
  });
  if (showRows) {
    boards.forEach((board, index) => {
      items.push({
        kind: 'board',
        key: `board:${board.key}`,
        board,
        position: groupedCellPosition(index, boards.length),
      });
    });
  } else if (boardsState === 'loading') {
    items.push({ kind: 'boardsLoading', key: 'boardsLoading' });
  } else if (boardsState === 'error') {
    items.push({ kind: 'boardsError', key: 'boardsError' });
  } else {
    items.push({ kind: 'boardsEmpty', key: 'boardsEmpty' });
  }

  // One cell for both staff groups: "Get climbers here", then "Run your gym".
  if (model.shareTools.length > 0 || model.staffTools.length > 0) {
    items.push({ kind: 'staff', key: 'staff', shareTools: model.shareTools, tools: model.staffTools });
  }
  if (model.info.length > 0) {
    items.push({ kind: 'info', key: 'info', rows: model.info });
  }
  if (claimItem && !claimCardLeads(model.claimCard)) {
    items.push(claimItem);
  }
  if (canReport) {
    items.push({ kind: 'report', key: 'report' });
  }
  return items;
}

/** The index of the Boards header, for Start here's "Check the boards". */
export function boardsHeaderIndex<Board>(items: readonly GymPageItem<Board>[]): number {
  return items.findIndex((item) => item.kind === 'boardsHeader');
}

/** Whether the page should ask for the viewer's own pending claim: only where a claim card could show. */
export function shouldLoadPendingClaim(gym: GymPageGym, viewer: GymPageViewer): boolean {
  if (!viewer.isAuthenticated) {
    return false;
  }
  const role = gymViewerRole(gym, viewer);
  if (staffRoleOf(role) !== null || role === 'moderator') {
    return false;
  }
  return gym.listingState !== 'RUN_BY_GYM' && gym.isPublic;
}
