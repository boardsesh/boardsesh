import { EDIT_WINDOW_MS, type SavedClimbSnapshot } from './helpers';

/**
 * Who can see a climb. Three values, even though only `draft` and `published`
 * are reachable today: `feedback` ("asking for feedback", public and still
 * editable) arrives with #3623. Its storage is not decided there yet, so this
 * state is derived from the row's `is_draft` flag and never persisted as such.
 */
export type ClimbVisibility = 'draft' | 'feedback' | 'published';

/** Whether "Ask for feedback" can be chosen. Off until #3623 ships. */
export const FEEDBACK_VISIBILITY_AVAILABLE = false;

/** The visibility of the row the editor is attached to. No row yet reads as a draft. */
export function visibilityOfSnapshot(saved: SavedClimbSnapshot | null): ClimbVisibility {
  if (!saved || saved.isDraft) {
    return 'draft';
  }
  return 'published';
}

/** What `is_draft` a save with this visibility writes. */
export function isDraftForVisibility(visibility: ClimbVisibility): boolean {
  return visibility === 'draft';
}

/**
 * Whole hours left in a published climb's edit window, rounded up, or null when
 * the climb is a draft, has no publish time, or the window has closed.
 */
export function editWindowHoursLeft(saved: SavedClimbSnapshot | null, now: number = Date.now()): number | null {
  if (!saved || saved.isDraft || !saved.publishedAt) {
    return null;
  }
  const publishedMs = Date.parse(saved.publishedAt);
  if (!Number.isFinite(publishedMs)) {
    return null;
  }
  const leftMs = EDIT_WINDOW_MS - (now - publishedMs);
  if (leftMs <= 0) {
    return null;
  }
  return Math.max(1, Math.ceil(leftMs / (60 * 60 * 1000)));
}

export type SaveSheetRowId = 'published' | 'feedback' | 'draft';

export type SaveSheetRow = {
  id: SaveSheetRowId;
  /** The climb already has this visibility. */
  checked: boolean;
  /** Shown but not tappable ("Ask for feedback" before #3623). */
  disabled: boolean;
  /** Shown with a "Soon" pill. */
  soon: boolean;
  /**
   * Which subtitle the row reads. `hide` is the Draft row on a published climb
   * ("Hide it again"); `wall` is the Draft row on a spray wall, where climbers
   * who can see the wall can also see its drafts.
   */
  copy: 'default' | 'hide' | 'wall';
};

export type SaveSheetModel = {
  rows: SaveSheetRow[];
  /** "Editable for N more hours" under the title, on a published climb. */
  editHoursLeft: number | null;
};

export type SaveSheetInput = {
  saved: SavedClimbSnapshot | null;
  /** A spray wall: its drafts are visible to the wall's climbers, not only the setter. */
  sprayWall: boolean;
  now?: number;
  feedbackAvailable?: boolean;
};

/**
 * The Save sheet's rows. A row tap saves at once, so the rows are the choice.
 *
 * - A draft (or a climb with no row yet): Public, Ask for feedback (soon), Draft.
 * - A published climb inside its 24 hour window: Public ticked, and Draft as
 *   "Hide it again" (owner decision 2026-12-13: the window is the only condition).
 * - A published climb past the window cannot be saved at all, so the sheet has
 *   nothing to offer but Public; the editor never opens the sheet then.
 */
export function deriveSaveSheet({
  saved,
  sprayWall,
  now = Date.now(),
  feedbackAvailable = FEEDBACK_VISIBILITY_AVAILABLE,
}: SaveSheetInput): SaveSheetModel {
  const visibility = visibilityOfSnapshot(saved);
  const editHoursLeft = editWindowHoursLeft(saved, now);
  const published = visibility === 'published';
  const rows: SaveSheetRow[] = [
    { id: 'published', checked: published, disabled: false, soon: false, copy: 'default' },
    {
      id: 'feedback',
      checked: visibility === 'feedback',
      disabled: !feedbackAvailable,
      soon: !feedbackAvailable,
      copy: 'default',
    },
  ];
  if (!published || editHoursLeft !== null) {
    const draftCopy = sprayWall ? 'wall' : 'default';
    rows.push({
      id: 'draft',
      checked: false,
      disabled: false,
      soon: false,
      copy: published ? 'hide' : draftCopy,
    });
  }
  return { rows, editHoursLeft: published ? editHoursLeft : null };
}

/**
 * How a create session ended, for `Create Climb Closed`:
 * - `published`: the climb is public;
 * - `draft`: a draft on the server;
 * - `local_only`: holds kept only on this phone (signed out, or not uploaded yet);
 * - `empty`: nothing painted.
 */
export type CreateClimbCloseOutcome = 'published' | 'draft' | 'local_only' | 'empty';

export function createClimbCloseOutcome(input: {
  holdCount: number;
  saved: SavedClimbSnapshot | null;
}): CreateClimbCloseOutcome {
  if (input.saved && !input.saved.isDraft) {
    return 'published';
  }
  if (input.saved && input.saved.delivery !== 'queued') {
    return 'draft';
  }
  if (input.holdCount > 0) {
    return 'local_only';
  }
  return 'empty';
}

/** Whole hours between a draft's creation and `now`, or null when unknown. */
export function draftAgeHours(createdAt: string | null | undefined, now: number = Date.now()): number | null {
  if (!createdAt) {
    return null;
  }
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) {
    return null;
  }
  return Math.max(0, Math.floor((now - createdMs) / (60 * 60 * 1000)));
}

/**
 * Whether the server copy of the working climb should be refreshed now.
 *
 * Only a draft autosaves to the server: a published climb's edits go public,
 * so they wait for the climber's Save. Nothing is sent signed out, offline,
 * without a hold, while a remix still shows holds the wall lost, or while
 * another save is on the wire.
 */
export function shouldAutosaveToServer(input: {
  authenticated: boolean;
  online: boolean;
  visibility: ClimbVisibility;
  hasHolds: boolean;
  blocked: boolean;
  /** The working copy differs from what the server last stored. */
  dirty: boolean;
  saveInFlight: boolean;
}): boolean {
  return (
    input.authenticated &&
    input.online &&
    input.visibility === 'draft' &&
    input.hasHolds &&
    !input.blocked &&
    input.dirty &&
    !input.saveInFlight
  );
}

const AUTO_DRAFT_NUMBER_SAMPLE = 987654321;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether `name` is an automatic draft name ("Draft 3") in the climber's language.
 * `formatAutoName` is the translated template, e.g. `(n) => t('…autoName', { number: n })`.
 * Such a name does not count as a name for Public: a climb must not go public
 * called "Draft 3".
 */
export function isAutoDraftName(name: string, formatAutoName: (draftNumber: number) => string): boolean {
  const trimmed = name.trim();
  if (trimmed === '') {
    return false;
  }
  const sample = formatAutoName(AUTO_DRAFT_NUMBER_SAMPLE);
  const [prefix, suffix] = sample.split(String(AUTO_DRAFT_NUMBER_SAMPLE));
  if (suffix === undefined) {
    return false;
  }
  return new RegExp(`^${escapeRegExp(prefix.trim())}\\s*\\d+\\s*${escapeRegExp(suffix.trim())}$`, 'u').test(trimmed);
}

/** The next automatic draft number: one past the climber's own drafts on this board. */
export function nextAutoDraftNumber(ownDraftCount: number | null | undefined): number {
  return Math.max(0, ownDraftCount ?? 0) + 1;
}
