// Local autosave for the in-progress create-climb form, keyed per board
// config so switching boards (or angle) restores the right working draft. This
// is NOT the server-side draft list (that lives in board_climb_stats and is
// read via SEARCH_CLIMBS `onlyDrafts`); this is a single client-only snapshot
// of whatever the user is currently painting, so a backgrounded app or an
// accidental navigation doesn't lose their work-in-progress.
//
// Backed by AsyncStorage (non-secret UI state) via the shared preference store.

import {
  getPreference,
  listPreferenceKeys,
  setPreference,
  removePreference,
  removePreferencesMatching,
} from './preference-store';
import { sprayAuthoringToken, sprayVersionToken } from './spray/spray-wall-registry';
import type { UserStorageOwner } from './user-storage-owner';

/** Which authoring mode wrote this slot. Diagnostic only — the key decides. */
export type CreateClimbDraftOrigin = 'new' | 'edit' | 'fork';

export type CreateClimbDraft = {
  /** Stable spray identity allocated before an explicit save can reach storage or network. */
  pendingClimbUuid?: string;
  /**
   * JSON.stringify of the editor's active-frame LitUpHoldsMap. Kept for
   * backward compatibility — `framesJson` below is the full route and takes
   * priority when present.
   */
  holdsJson: string;
  /** JSON.stringify(LitUpHoldsMap[]) — the full frame sequence. */
  framesJson?: string;
  name: string;
  description: string;
  /**
   * "No matching" toggle. Explicit since the rule stopped being inferable from
   * the description on every board: the leading `No match` line is an Aurora wire
   * convention, and on the code-driven boards a description that starts with
   * those words is just prose. Optional so a slot written before this field
   * still restores — from the description sniff, which is all it ever had.
   */
  noMatch?: boolean;
  isDraft: boolean;
  /** "No kickboard" toggle — feet allowed, kickboard off-limits. Optional so old
   *  persisted drafts without it still pass the type guard and default to false. */
  noKickboard?: boolean;
  /** "Campus" toggle — no feet at all. Optional for the same back-compat reason. */
  campus?: boolean;
  /** "Any feet" toggle — feet may use any hold, not only the marked ones. The
   *  opposite of `campus`, and mutually exclusive with it. Optional for the same
   *  back-compat reason: a slot written before this rule existed restores with the
   *  board's default (feet on the marked holds). */
  anyFeet?: boolean;
  /**
   * Whether the setter has switched this climb into route mode. Route-ness is
   * otherwise inferred from `frames.length > 1`, which cannot express the state
   * a setter is in right after choosing "Make it a route" and before adding the
   * second frame — restoring such a draft without this would silently drop them
   * back to a boulder. Optional for back-compat; a slot written before route
   * mode existed restores as a boulder, then infers `true` from a multi-frame
   * `framesJson`.
   */
  routeMode?: boolean;
  /**
   * Authored per-frame pace in milliseconds — what the published climb's
   * `frames_pace` will be. Optional: a slot written before the pace was
   * authorable restores at `DEFAULT_PACE_MS`, which is what those climbs
   * already play at.
   */
  framesPaceMs?: number;
  /**
   * JSON.stringify of the `SavedClimbSnapshot` this working copy is attached to,
   * once it has been saved to the server at least once. Restoring it re-links a
   * cold-started session to its row, so the next Save UPDATES that climb instead
   * of creating a duplicate. Absent for a never-saved WIP.
   */
  savedClimbJson?: string;
  /**
   * Payload signature at the last successful server save. Restoring it lets the
   * editor distinguish the account copy from newer phone-only edits.
   */
  savedPayloadSignature?: string;
  /** Which authoring mode wrote this payload. Diagnostic; not read on restore. */
  origin?: CreateClimbDraftOrigin;
  /** Wall-clock of the last content change. Diagnostic; not rendered (no `updated_at` on Climb to be honest against). */
  updatedAtMs?: number;
};

const KEY_PREFIX = 'boardsesh_create_climb_draft:';
// Only aliases for the currently authorized wall/version are eligible to migrate.
const legacyDraftKeys = new Map<string, string>();

/**
 * Stable per-board key of the form
 * `${boardName}:${layoutId}:${sizeId}:${setIds}:${angle}` so two configs that
 * differ in any of those restore independent working drafts. `setIds` matters
 * because Kilter/Tension share a layout/size/angle across "original" vs
 * "commercial" (bolt-on) hold sets — leaving it out lets a draft from one set
 * restore hold IDs that don't exist in the current set.
 *
 * A spray wall uses its immutable wall UUID. Publishing more holds keeps the
 * slot; resetting creates a different wall/layout. Current-version legacy slots
 * migrate on their first read, with the old copy retained until deliberate clear.
 */
export function createClimbDraftKey(config: {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
}): string {
  const spray = sprayAuthoringToken(config.boardName, config.layoutId);
  const boardKey = `${config.boardName}:${config.layoutId}:${config.sizeId}${spray}:${config.setIds}:${config.angle}`;
  if (config.boardName === 'spray' && spray !== '-sw0') {
    const legacyToken = sprayVersionToken(config.boardName, config.layoutId);
    legacyDraftKeys.set(
      boardKey,
      `${config.boardName}:${config.layoutId}:${config.sizeId}${legacyToken}:${config.setIds}:${config.angle}`,
    );
  }
  return boardKey;
}

/**
 * Slot for editing one existing climb. Identity is in the KEY, so an edit
 * session can autosave without ever colliding with the board-config-keyed
 * new-climb slot — which is what forced autosave off in edit mode before.
 * Deterministic, so reopening the same climb finds it with no stored pointer.
 */
export function createClimbEditDraftKey(boardType: string, uuid: string): string {
  return `edit:${boardType}:${uuid}`;
}

/**
 * Slot for a remix/fork session, one per board config. Separate from the
 * new-climb slot so opening a fork can't clobber a real new-climb WIP, and
 * restorable from a plain creator mount after the app is killed.
 */
export function createClimbForkDraftKey(boardKey: string): string {
  const forkKey = `fork:${boardKey}`;
  const legacyKey = legacyDraftKeys.get(boardKey);
  if (legacyKey) {
    legacyDraftKeys.set(forkKey, `fork:${legacyKey}`);
  }
  return forkKey;
}

/**
 * Whether this platform can actually persist a draft right now. Always true on
 * native; the browser fork returns false for a signed-out visitor, whose writes
 * are silently dropped. The status line reads this so it never claims a draft is
 * "saved on this phone" when nothing was written.
 */
export function isDraftStorageAvailable(_owner?: UserStorageOwner | null): boolean {
  return true;
}

function storageKey(boardKey: string): string {
  return `${KEY_PREFIX}${boardKey}`;
}

// Requires only the four fields the ORIGINAL payload shape carried, so every
// draft already sitting on a device keeps validating and restoring. Every field
// added since is optional — do not tighten this without a migration.
function isCreateClimbDraft(value: unknown): value is CreateClimbDraft {
  if (value == null || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<CreateClimbDraft>;
  return (
    typeof candidate.holdsJson === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.description === 'string' &&
    typeof candidate.isDraft === 'boolean'
  );
}

/** Returns the saved working draft for this board, or null if none/invalid. */
export async function loadDraft(boardKey: string, _owner?: UserStorageOwner | null): Promise<CreateClimbDraft | null> {
  const legacyKey = legacyDraftKeys.get(boardKey);
  const stored = await getPreference<unknown>(storageKey(boardKey));
  if (isCreateClimbDraft(stored)) {
    return stored;
  }
  if (!legacyKey) {
    return null;
  }
  const legacyDraft = await getPreference<unknown>(storageKey(legacyKey));
  if (!isCreateClimbDraft(legacyDraft)) {
    return null;
  }
  try {
    await setPreference(storageKey(boardKey), legacyDraft);
  } catch {
    // A destination write failure must not turn a successfully read legacy
    // draft into an empty editor. Its existing durable copy remains available.
  }
  return legacyDraft;
}

/** Persists the current working draft for this board (overwrites any prior). */
export async function saveDraft(
  boardKey: string,
  draft: CreateClimbDraft,
  _owner?: UserStorageOwner | null,
): Promise<void> {
  await setPreference(storageKey(boardKey), draft);
}

/** Drops the working draft for this board (after save, clear, or empty form). */
export async function clearDraft(boardKey: string, _owner?: UserStorageOwner | null): Promise<void> {
  const legacyKey = legacyDraftKeys.get(boardKey);
  await removePreference(storageKey(boardKey));
  if (legacyKey) {
    await removePreference(storageKey(legacyKey));
  }
}

/** Kept for older callers; maintenance must never erase recoverable work. */
export function clearSupersededSprayDrafts(_layoutId: number, _currentVersionToken: string): Promise<void> {
  return Promise.resolve();
}

/** Drops every locally saved create-climb draft for the departing account. */
export function clearAllCreateClimbDrafts(_owner?: UserStorageOwner | null): Promise<void> {
  return removePreferencesMatching((key) => key.startsWith(KEY_PREFIX));
}

/** The board a new-climb slot was painted on, read back from its key. */
export type PhoneDraftBoard = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

/** A working copy that only this phone holds: what the creator's My climbs shelf lists beside the account's drafts. */
export type PhoneOnlyDraft = {
  /** The slot's board key, angle included. */
  boardKey: string;
  /** The board and angle to reopen it on. */
  board: PhoneDraftBoard;
  draft: CreateClimbDraft;
};

/**
 * Reads a new-climb slot key back into its board, or null for anything else
 * (an edit or remix slot, a malformed key). A key that does not come out the
 * same when rebuilt is left out too: a spray wall this phone can no longer
 * reach, or one reset since, would open an empty editor instead of the draft.
 */
export function parseCreateClimbDraftKey(boardKey: string): PhoneDraftBoard | null {
  const parts = boardKey.split(':');
  if (parts.length !== 5) {
    return null;
  }
  const [boardName, layoutText, sizeText, setIds, angleText] = parts;
  const sizeMatch = /^\d+/.exec(sizeText);
  if (!boardName || !setIds || !sizeMatch || !/^\d+$/.test(layoutText) || !/^-?\d+$/.test(angleText)) {
    return null;
  }
  const board: PhoneDraftBoard = {
    boardName,
    layoutId: Number(layoutText),
    sizeId: Number(sizeMatch[0]),
    setIds,
    angle: Number(angleText),
  };
  // `-sw0` is the token of a spray wall this phone has not loaded: no wall to open it on.
  if (sizeText.endsWith('-sw0')) {
    return null;
  }
  return createClimbDraftKey(board) === boardKey ? board : null;
}

/** True when a slot holds at least one painted hold. */
export function draftHasHolds(draft: CreateClimbDraft): boolean {
  const frames = draft.framesJson ?? `[${draft.holdsJson}]`;
  try {
    const parsed: unknown = JSON.parse(frames);
    if (!Array.isArray(parsed)) {
      return false;
    }
    return parsed.some((frame) => frame != null && typeof frame === 'object' && Object.keys(frame).length > 0);
  } catch {
    return false;
  }
}

/**
 * True when the account has no copy of this slot yet: never saved, or saved
 * offline and still waiting in the outbox. Those are the drafts only this phone
 * can list, because My climbs reads the server.
 */
export function isPhoneOnlyDraft(draft: CreateClimbDraft): boolean {
  if (!draftHasHolds(draft)) {
    return false;
  }
  if (!draft.savedClimbJson) {
    return true;
  }
  try {
    const saved = JSON.parse(draft.savedClimbJson) as { delivery?: unknown } | null;
    return saved?.delivery === 'queued';
  } catch {
    return true;
  }
}

/**
 * The new-climb slots on every board and angle that only this phone holds,
 * newest first. Remix and edit slots are left out: a remix needs its parent to
 * reopen, and an edit already has a row in the account.
 */
export async function listPhoneOnlyDrafts(): Promise<PhoneOnlyDraft[]> {
  const keys = await listPreferenceKeys((key) => key.startsWith(KEY_PREFIX));
  const found: PhoneOnlyDraft[] = [];
  for (const key of keys) {
    const boardKey = key.slice(KEY_PREFIX.length);
    const board = parseCreateClimbDraftKey(boardKey);
    if (!board) {
      continue;
    }
    const stored = await getPreference<unknown>(key);
    if (!isCreateClimbDraft(stored) || !isPhoneOnlyDraft(stored)) {
      continue;
    }
    found.push({ boardKey, board, draft: stored });
  }
  return found.sort((first, second) => (second.draft.updatedAtMs ?? 0) - (first.draft.updatedAtMs ?? 0));
}
