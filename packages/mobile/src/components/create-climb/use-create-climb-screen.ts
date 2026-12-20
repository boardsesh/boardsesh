import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import type { BoardName, Climb, UpdateClimbInput } from '@boardsesh/shared-schema';
import {
  isNoMatchClimb,
  usesAuroraNoMatchDescription,
  withNoMatch,
  CLIMB_CHARACTERISTICS,
  getMoonBoardMethod,
  isAnyFeet,
  isNoKickboard,
  isCampus,
  isNoMatch,
  withCharacteristic,
} from '@boardsesh/shared-schema';
import { getBoardCapabilities } from '@boardsesh/board-config';
import {
  useCreateClimb,
  computeCanUpdate,
  computeEditLocked,
  buildInitialFrames,
  createClimbCloseOutcome,
  deriveSaveSheet,
  draftAgeHours,
  isAutoDraftName,
  nextAutoDraftNumber,
  shouldAutosaveToServer,
  visibilityOfSnapshot,
  type CreateClimbCloseOutcome,
  type SavedClimbSnapshot,
} from '@boardsesh/create-climb-react';
import { useBoardActions, isDuplicateClimbError } from '@boardsesh/board-react';
import { DEFAULT_PACE_MS, clampAuthoredPaceMs, resolveStoredPaceMs } from '@boardsesh/playback-react';
import { GraphQLOperationError } from '@boardsesh/graphql-client';
import { getLayoutName } from '@boardsesh/board-constants/product-sizes';
import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { useAuth } from '../../providers/auth-provider';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { useProfile, useClimb } from '../../lib/graphql/hooks';
import { resolveProvisionalSetter } from './provisional-setter';
import { climbEditRefusal, climbEditRefusalMessage } from './climb-edit-refusal';
import { useQueueActions } from '../../providers/queue-provider';
import { useToast } from '../../providers/toast-provider';
import { climbToQueueItem } from '../../lib/climb-to-queue-item';
import {
  authoringAngle,
  getSprayWall,
  refreshSprayWall,
  SPRAY_BOARD_NAME,
  sprayWallUuidFor,
} from '../../lib/spray/spray-wall-registry';
import { sprayWallLifecycleRefusal, sprayWallRefusalMeansStaleWall } from '../../lib/graphql/extract-error-message';
import { sprayWallLifecycleMessage } from '../../lib/spray/spray-lifecycle-copy';
import {
  loadDraft,
  saveDraft,
  clearDraft,
  createClimbDraftKey,
  createClimbEditDraftKey,
  createClimbForkDraftKey,
  isDraftStorageAvailable,
  type CreateClimbDraft,
} from '../../lib/create-climb-draft-store';
import { computeRoleCapacity, getNextBrushRole, getPaintRoles, type BrushRole } from './brush-roles';
import { defaultAnyFeet, hasFootHolds, nextAnyFeetForFeetChange } from './spray-climb-rules';
import { useCreateClimbAutosave } from './use-create-climb-autosave';
import { deriveDraftStatusView, type DraftStatusView } from './draft-status-view';
import { useAuthoringWallControl } from './use-authoring-wall-control';
import { resolveCreateWallTap } from './create-wall-control';
import type { WallControlAction } from '../play-drawer/wall-control';
import { useCreateClimbPlayback } from './use-create-climb-playback';
import { invalidateMyDraftQueries } from '../../lib/graphql/invalidate-my-draft-queries';

// The save button's visual state, derived from auth + the saved-climb snapshot +
// in-flight state. Lives here (the controller computes it) so the UI imports it.
export type SaveButtonState = 'ready' | 'saving' | 'justSaved' | 'editLocked' | 'login';

/** The visibility a Save writes: what the climber picked in the Save sheet. */
export type SaveTarget = 'published' | 'draft';

/** What a close did with the climb, and which line the screen shows after it. */
export type CreateClimbCloseSummary = {
  outcome: CreateClimbCloseOutcome;
  holdCount: number;
  /** The account row, when there is one. */
  climbUuid: string | null;
  /** `drafts`: "Saved to your drafts"; `phone`: "Kept on this phone"; null: nothing to say. */
  notice: 'drafts' | 'phone' | null;
};

/** Quiet time after the last change before a draft is written to the account. */
export const SERVER_AUTOSAVE_DEBOUNCE_MS = 5000;
/**
 * How long Put on board waits for its connect to start before it stops
 * meaning to put the climb up once the link holds.
 */
export const PUT_AFTER_CONNECT_START_MS = 3000;

const subscribeToOnline = (onChange: () => void) => onlineManager.subscribe(onChange);
const readOnline = () => onlineManager.isOnline();

export type CreateClimbBoard = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

type UseCreateClimbScreenArgs = {
  board: CreateClimbBoard;
  /** Single-frame holds string to seed a fork from (no savedClimb tracked). */
  forkFrames?: string;
  forkName?: string;
  forkDescription?: string;
  /** The source climb's `characteristics`, JSON-encoded by the route param, so a
   *  remix inherits its climb rules instead of silently resetting them (#4832).
   *  Absent means the source carried none; `"[]"` means it carried an explicitly
   *  empty set (all rules at their defaults) — a real difference for `noMatch`,
   *  whose legacy fallback is only consulted when the array is absent. */
  forkCharacteristics?: string;
  /** When set, fetch and edit this existing climb in place. */
  editClimbUuid?: string;
  /** Called after a successful publish (non-draft save) so the screen can
   *  dismiss the drawer and let the success toast show over the list. */
  onPublished?: () => void;
  /** Called after the Save sheet's Draft row saved, so the screen can close the
   *  editor and say where the draft went. */
  onSavedDraft?: (saved: SavedClimbSnapshot) => void;
  /** The climber's own drafts on this board (null while unknown). Numbers the
   *  automatic "Draft N" name. */
  ownDraftCount?: number | null;
  /** Deletes the account draft "Discard and start over" threw away. */
  onDiscardServerDraft?: (uuid: string) => void;
  /** Replaces edit/fork route identity with a plain creator after Start new. */
  onStartedNewClimb?: () => void;
  /**
   * The spray wall's live cache token (`''` off spray), from `useSprayWallToken`.
   *
   * `createClimbDraftKey` folds the wall VERSION into the autosave slot, but it
   * reads it out of a module-level registry — so a controller mounted before the
   * wall landed would memoise the `-sv0` key and keep autosaving into a slot the
   * loader's superseded-draft sweep has already removed. Passing the token in
   * makes the key recompute when the wall arrives.
   */
  sprayWallToken?: string;
};

const JUST_SAVED_MS = 3000;

/** Field separator for the payload signature — cannot occur in JSON or user text. */
const SIGNATURE_SEPARATOR = '\u0000';

type PayloadSignatureFields = {
  holdsJson: string;
  framesJson: string;
  name: string;
  description: string;
  noMatch: boolean;
  noKickboard: boolean;
  campus: boolean;
  anyFeet: boolean;
  isDraft: boolean;
  framesPaceMs: number;
};

function createPayloadSignature(fields: PayloadSignatureFields): string {
  const parts = [
    fields.holdsJson,
    fields.framesJson,
    fields.name,
    fields.description,
    fields.noMatch ? '1' : '0',
    fields.noKickboard ? '1' : '0',
    fields.campus ? '1' : '0',
    fields.anyFeet ? '1' : '0',
    fields.isDraft ? '1' : '0',
  ];
  // Appended only when the setter moved it off the default, which keeps every
  // signature written before the pace was authorable byte-identical. Signatures
  // are opaque equality checks compared against a value PERSISTED in the draft
  // slot, so widening the format unconditionally would make every stored draft
  // on every phone announce "unsynced edits" once after the update — a lie, for
  // a field the climber never touched.
  //
  // Only the pace is signed, not `routeMode`: the pace changes what Save writes,
  // whereas toggling route mode at one frame changes no field of the payload at
  // all (a single-frame climb always publishes `frames_pace: 0`).
  if (fields.framesPaceMs !== DEFAULT_PACE_MS) {
    parts.push(`pace:${fields.framesPaceMs}`);
  }
  return parts.join(SIGNATURE_SEPARATOR);
}

/** The same payload signature at another visibility (the `isDraft` part, ninth). */
export function withDraftFlag(signature: string, isDraft: boolean): string {
  const parts = signature.split(SIGNATURE_SEPARATOR);
  if (parts.length < 9) {
    return signature;
  }
  parts[8] = isDraft ? '1' : '0';
  return parts.join(SIGNATURE_SEPARATOR);
}

/**
 * A saved signature as this build writes it. Builds before #5971 appended the
 * spray setter grade as a last `grade:N` part; the editor has no grade any more,
 * so a stored draft carrying one would read as "edited since you saved" for good.
 * Dropping the part keeps such a draft unedited.
 */
export function withoutStoredGrade(signature: string | undefined): string | undefined {
  if (signature === undefined) {
    return undefined;
  }
  return signature.replace(new RegExp(`${SIGNATURE_SEPARATOR}grade:\\d+$`), '');
}

/**
 * Decode the `forkCharacteristics` route param.
 *
 * Returns `null` for an absent or unusable param and the array (possibly empty)
 * for a well-formed one, because the two mean different things downstream: an
 * absent array is the only case where `noMatch` falls back to sniffing the
 * source description for the legacy `No match` prefix. A malformed param reads
 * as absent — a fork with slightly wrong rules is recoverable, a render crash on
 * a hand-edited deep link is not (#3804 is the same lesson one route over).
 */
export function parseForkCharacteristics(serialized: string | undefined): string[] | null {
  if (!serialized) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!Array.isArray(parsed)) {
      return null;
    }
    return parsed.filter((token): token is string => typeof token === 'string');
  } catch {
    return null;
  }
}

function parseSavedClimbSnapshot(serialized: string | undefined): SavedClimbSnapshot | null {
  if (!serialized) {
    return null;
  }
  try {
    const parsed = JSON.parse(serialized) as Partial<SavedClimbSnapshot>;
    if (typeof parsed?.uuid !== 'string' || typeof parsed?.boardType !== 'string') {
      return null;
    }
    return {
      uuid: parsed.uuid,
      controllerRouteUuid: typeof parsed.controllerRouteUuid === 'string' ? parsed.controllerRouteUuid : null,
      boardType: parsed.boardType,
      createdAt: parsed.createdAt ?? null,
      publishedAt: parsed.publishedAt ?? null,
      isDraft: parsed.isDraft ?? true,
      ...(parsed.delivery === 'queued' || parsed.delivery === 'acknowledged' ? { delivery: parsed.delivery } : {}),
    };
  } catch {
    // Corrupt snapshot — restore the paint, drop the row link. The next Save
    // creates a fresh climb rather than updating an unknown uuid.
    return null;
  }
}

/** Duplicate-publish detail surfaced inline so the user can view the match. */
export type PublishDuplicateError = {
  existingClimbUuid: string | null;
  existingClimbName: string | null;
};

function readDuplicateExtensions(err: unknown): PublishDuplicateError {
  if (err instanceof GraphQLOperationError) {
    const extensions = err.extensions as { existingClimbUuid?: unknown; existingClimbName?: unknown } | undefined;
    return {
      existingClimbUuid: typeof extensions?.existingClimbUuid === 'string' ? extensions.existingClimbUuid : null,
      existingClimbName: typeof extensions?.existingClimbName === 'string' ? extensions.existingClimbName : null,
    };
  }
  return { existingClimbUuid: null, existingClimbName: null };
}

/**
 * Compute the full desired boolean state of the freely-toggleable climb
 * characteristics (no_kickboard / campus) from the editor's two switches. The
 * server merges this array onto whatever else is already on the row (no_match,
 * MoonBoard method tokens), so only these two tokens are ever represented here.
 */
function buildToggleableCharacteristics(noKickboard: boolean, campus: boolean): string[] | null {
  let characteristics: string[] = [];
  characteristics = withCharacteristic(characteristics, CLIMB_CHARACTERISTICS.NO_KICKBOARD, noKickboard);
  characteristics = withCharacteristic(characteristics, CLIMB_CHARACTERISTICS.CAMPUS, campus);
  return characteristics.length > 0 ? characteristics : null;
}

/**
 * Same as {@link buildToggleableCharacteristics}, but also folds in no_match and
 * any_feet — used only for the LOCAL provisional queue-item display
 * (buildProvisionalClimb), never for the save/update payload.
 * `ClimbAttributeIcons` prefers the `characteristics` array over the legacy
 * `is_no_match` bool the moment the array is non-null, so a provisional row with,
 * say, campus=true and noMatch=true would otherwise show the campus badge but
 * silently drop the no-match one. The real saved row doesn't have this problem:
 * the server derives both from their own input fields independently of the
 * client-supplied `characteristics` field, and rejects any_feet inside it.
 *
 * Always non-null on a board that states its rules explicitly (Woods): there,
 * `[]` is the meaningful "all defaults" answer and null would read as "we don't
 * know this climb's rules" — which is exactly what the editor DOES know.
 */
function buildProvisionalCharacteristics(
  noMatch: boolean,
  noKickboard: boolean,
  campus: boolean,
  anyFeet: boolean,
  rulesAlwaysKnown: boolean,
): string[] | null {
  let characteristics = buildToggleableCharacteristics(noKickboard, campus) ?? [];
  characteristics = withCharacteristic(characteristics, CLIMB_CHARACTERISTICS.NO_MATCH, noMatch);
  characteristics = withCharacteristic(characteristics, CLIMB_CHARACTERISTICS.ANY_FEET, anyFeet);
  if (characteristics.length > 0) {
    return characteristics;
  }
  return rulesAlwaysKnown ? [] : null;
}

/**
 * The create-climb screen controller. Composes the shared hold-state machine
 * with auth, the board provider's save/update mutations, the per-board local
 * autosave, BLE preview, and the queue, and exposes a save state machine the
 * create drawer's action bar renders.
 */
export function useCreateClimbScreen({
  board,
  forkFrames,
  forkName,
  forkDescription,
  forkCharacteristics,
  editClimbUuid,
  onPublished,
  onSavedDraft,
  ownDraftCount = null,
  onDiscardServerDraft,
  onStartedNewClimb,
  sprayWallToken = '',
}: UseCreateClimbScreenArgs) {
  const router = useRouter();
  const { t } = useTranslation('climbs');
  const { t: tBoards } = useTranslation('boards');
  const { isAuthenticated, saveClimb, updateClimb } = useBoardActions();
  const auth = useAuth();
  const { data: profile } = useProfile();
  const { setCurrentClimb, refreshAuthoredClimb } = useQueueActions();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const boardVisibilityRef = useRef(isBoardConfigVisible);
  boardVisibilityRef.current = isBoardConfigVisible;

  const isForking = !!forkFrames;
  const isEditing = !!editClimbUuid;
  const boardCapabilities = getBoardCapabilities(board.boardName);
  // Aurora carries "no matching" as a `No match` line at the head of the climb
  // description, so that prefix is a real signal there and must keep round-tripping.
  // On the code-driven boards it is not a convention at all — a description
  // starting with those words is the setter's prose — so neither the seed nor the
  // save payload is allowed to touch it.
  const usesNoMatchDescription = usesAuroraNoMatchDescription(board.boardName);
  // Woods says both climb rules on every problem, so an authored Woods climb has
  // to store a KNOWN answer for each of them — `[]` (all defaults), never the
  // null that reads as "nobody recorded the rules for this climb".
  const rulesAlwaysKnown = boardCapabilities.explicitClimbRules;

  // A remix inherits its source's rules. Parsed once from the route param, which
  // preserves the absent-vs-empty distinction the noMatch fallback below turns on.
  const seededForkCharacteristics = useMemo(
    () => (isForking ? parseForkCharacteristics(forkCharacteristics) : null),
    [isForking, forkCharacteristics],
  );

  // Seed the editor from a fork's frames once, preserving every frame of a
  // multi-frame source route (an empty single frame otherwise). Edit mode
  // seeds asynchronously below (guarded by a ref).
  const initialFrames = useMemo(
    () => (isForking && forkFrames ? buildInitialFrames(forkFrames, board.boardName) : undefined),
    // Seed only once from the route param — board.boardName is stable per screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Maintenance publishes new hold targets without replacing this authoring
  // session. Missing painted ids are retained until the setter acknowledges them.
  const availableHoldIds = useMemo(() => {
    if (board.boardName !== SPRAY_BOARD_NAME) {
      return undefined;
    }
    const wall = getSprayWall(board.layoutId);
    return wall ? new Set(wall.holds.map((hold) => hold.id)) : undefined;
  }, [board.boardName, board.layoutId, sprayWallToken]);

  const {
    litUpHoldsMap,
    frames,
    frameCount,
    currentFrameIndex,
    setHoldState,
    generateFramesString,
    currentFrameBleString,
    startingCount,
    finishCount,
    isValid,
    canSave,
    canPublish,
    missingHoldIds,
    missingHoldCount,
    removeMissingHolds,
    resetHolds,
    loadFrames,
    restoreWorkingFrames,
    duplicateFrame,
    deleteFrame,
    goToFrame,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useCreateClimb(board.boardName, { initialFrames, availableHoldIds });

  const [selectedBrush, setSelectedBrush] = useState<BrushRole>('HAND');
  const [name, setName] = useState(isForking && forkName ? `${forkName} remix` : '');
  const initialDescription = () => {
    if (!isForking || !forkDescription) {
      return '';
    }
    return usesNoMatchDescription ? withNoMatch(forkDescription, false) : forkDescription;
  };
  const [description, setDescription] = useState(initialDescription());
  // The "no match" climb rule is a separate boolean in the editor. It rides the
  // save payload as an explicit field AND (for older servers, and for Aurora
  // round-tripping) as a leading "No match" line in the description, encoded only
  // at save time so the editable description field stays clean.
  //
  // Seeding PREFERS the structured flag: a stripped description is a string
  // sniff, and it is wrong for a source climb whose description happens to start
  // with those words, or whose no-match rule was set without one. The legacy
  // sniff is the fallback for exactly one case — a source that carried no
  // characteristics array at all, where the description is the only signal there
  // is.
  const [noMatch, setNoMatch] = useState(() => {
    if (!isForking) {
      return false;
    }
    if (seededForkCharacteristics) {
      return isNoMatch(seededForkCharacteristics);
    }
    return usesNoMatchDescription && forkDescription ? isNoMatchClimb(forkDescription) : false;
  });
  // A remix now carries every supported rule across (#4832). An absent
  // `forkCharacteristics` leaves them at their defaults, which is what a fork
  // from a source with no recorded rules should be.
  const [noKickboard, setNoKickboard] = useState(() => isNoKickboard(seededForkCharacteristics));
  // The raw setters are used by the restore/seed/reset paths, which apply a
  // whole coherent rule set at once. The UI gets the mutually-exclusive wrappers
  // below instead.
  const [campus, setCampusState] = useState(() => isCampus(seededForkCharacteristics));
  // A fork inherits its source's answer; a fresh climb takes the board's default,
  // which is OPEN on a spray wall — a field of holds with no set-piece feet, where
  // "feet anywhere" is the convention rather than the exception (#5443).
  //
  // The middle case is the one that bites. `saveClimb` stores NULL rather than an
  // empty array when a climb has no rule tokens at all, and "feet on the marked
  // holds" IS no token — so a wall climb with feet marked comes back carrying
  // nothing, `openRemix` sends no `forkCharacteristics`, and the board default
  // would open the remix with "Any feet" ON over the FOOT holds it just inherited.
  // `nextAnyFeetForFeetChange` cannot undo that either: the paint is already there
  // on the first evaluation, which is deliberately not a change. So on a board
  // where the paint answers this question, a rule-less fork reads the answer off
  // the paint it was seeded with. A catalogue board keeps its closed default,
  // exactly as before.
  const [anyFeet, setAnyFeetState] = useState(() => {
    if (seededForkCharacteristics) {
      return isAnyFeet(seededForkCharacteristics);
    }
    if (isForking) {
      return defaultAnyFeet(board.boardName) && !hasFootHolds(initialFrames?.[0] ?? {});
    }
    return defaultAnyFeet(board.boardName);
  });
  // Where "Save as draft" starts. Off on a spray wall, where Save publishes
  // (#5954); on everywhere else. A restored autosave slot and an edit session
  // both overwrite this with the value they carry.
  // What the account holds: a draft until the climber picks Public in the Save
  // sheet. Every new climb starts as one, a spray wall's included.
  const [isDraft, setIsDraft] = useState(true);

  // ---- Route mode. ----
  // Whether this climb is being authored as a route. Route-ness is inferred from
  // `frames.length > 1` everywhere else in the product (search filters read
  // `frames_count`), but the creator needs a state the data cannot express: the
  // moment after "Make it a route" and before the second frame exists. Without
  // it the transport could only appear once a route already existed, which is
  // the discoverability hole #4761 was opened to fix — and every boulder would
  // keep paying for route chrome it never uses.
  //
  // Deliberately NOT in the shared editor reducer: it is not an edit, so it must
  // not land in the undo stack. Seeded true when the editor opens on something
  // that already has frames (a fork, an edit, or a restored multi-frame draft).
  const [routeMode, setRouteMode] = useState(() => initialFrames != null && initialFrames.length > 1);

  // Authored per-frame pace, in milliseconds. This is the value the published
  // climb carries as `frames_pace`, and what the creator's own preview plays at,
  // so "0.8s" in the transport is honestly the shipped speed. Aurora, Kilter and
  // our own schema all store exactly ONE pace per climb — there is no per-frame
  // duration anywhere in the format — so this is a single scalar by design.
  const [framesPaceMs, setFramesPaceMs] = useState<number>(DEFAULT_PACE_MS);

  // The MoonBoard "method" of the climb this session is attached to, if any. The
  // editor cannot set or clear a method token (that is creation-time-only, via
  // SaveMoonBoardClimbInput), so a footless problem's own row keeps saying "no
  // feet" whatever this editor sends. Offering "Any feet" on top of it would let
  // a climber publish a climb that contradicts itself. Seeded from the edit
  // fetch and from a fork's characteristics.
  const [seededMethod, setSeededMethod] = useState<string | null>(() => getMoonBoardMethod(seededForkCharacteristics));
  const footlessMethod =
    seededMethod === CLIMB_CHARACTERISTICS.METHOD_FOOTLESS ||
    seededMethod === CLIMB_CHARACTERISTICS.METHOD_FOOTLESS_KICKBOARD;
  const anyFeetAvailable = !footlessMethod;

  // "Any feet" and "Campus" are opposite answers to the same question — where
  // may your feet go — so each one turns the other off rather than leaving a
  // climb that says both "anywhere" and "nowhere". `noKickboard` is a separate
  // question (may the kickboard be one of those places) and stays independent of
  // both.
  const setCampus = useCallback((next: boolean) => {
    setCampusState(next);
    if (next) {
      setAnyFeetState(false);
    }
  }, []);
  // Guarded, not just hidden: the row's MoonBoard method is authoritative and
  // this editor cannot change it, so "any feet" must be unreachable while the
  // method says there are none — through a stale render of the form as much as
  // through the switch.
  const setAnyFeet = useCallback(
    (next: boolean) => {
      if (next && footlessMethod) {
        return;
      }
      setAnyFeetState(next);
      if (next) {
        setCampusState(false);
      }
    },
    [footlessMethod],
  );

  // A footless method arriving after the toggle was already on (the edit fetch
  // resolves asynchronously) has to win for the same reason.
  useEffect(() => {
    if (footlessMethod) {
      setAnyFeetState(false);
    }
  }, [footlessMethod]);

  // Marking a foot hold and turning "any feet" on answer the same question, so on
  // a board that opens feet by default the switch follows the paint: the first
  // FOOT hold turns it off, and clearing the last one turns it back on. Only a
  // CHANGE moves it — a setter who marks feet and then turns the switch back on
  // by hand has said something the paint cannot, and must not be overruled on the
  // next render. See `nextAnyFeetForFeetChange`.
  const previousHasFeetRef = useRef<boolean | null>(null);
  const feetFollowPaint = defaultAnyFeet(board.boardName);
  // Read through a ref so a campus toggle does not re-run the rule on its own —
  // only a change in the painted feet may move the switch.
  const campusRef = useRef(campus);
  campusRef.current = campus;
  useEffect(() => {
    if (!feetFollowPaint) {
      return;
    }
    const hasFeet = hasFootHolds(litUpHoldsMap);
    const previousHasFeet = previousHasFeetRef.current;
    previousHasFeetRef.current = hasFeet;
    setAnyFeetState((current) => nextAnyFeetForFeetChange(previousHasFeet, hasFeet, current, campusRef.current));
  }, [feetFollowPaint, litUpHoldsMap]);

  const [savedClimb, setSavedClimb] = useState<SavedClimbSnapshot | null>(null);
  const savedClimbUuid = savedClimb?.uuid;
  // The latest server link, readable after an await. An explicit Save can wait on
  // a server autosave still in flight; reading `savedClimb` from the render that
  // started it would see no row yet and create the climb a second time.
  const savedClimbRef = useRef(savedClimb);
  savedClimbRef.current = savedClimb;
  // The uuid of a climb a silent autosave created and nobody has counted yet.
  // `Climb Created` waits for the climber's own Save of that climb.
  const createdByAutosaveRef = useRef<string | null>(null);
  useEffect(() => {
    if (board.boardName !== 'spray' || !savedClimbUuid) {
      return;
    }
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void Promise.all([
      import('../../db'),
      import('@boardsesh/offline-sync'),
      import('../../offline/offline-sync-adapter'),
    ])
      .then(([database, engine, delivery]) => {
        const refresh = async () => {
          const db = database.getDatabaseHandle();
          if (!db || cancelled) {
            return;
          }
          const pending = await engine.getLatestClimbMutationKey(db, 'spray', savedClimbUuid);
          const canonical = await db.getFirstAsync<{
            created_at: string | null;
            published_at: string | null;
            is_draft: number;
          }>("SELECT created_at, published_at, is_draft FROM board_climbs WHERE uuid = ? AND board_type = 'spray'", [
            savedClimbUuid,
          ]);
          if (cancelled) {
            return;
          }
          setSavedClimb((previous) =>
            previous?.uuid !== savedClimbUuid
              ? previous
              : {
                  ...previous,
                  delivery: pending ? 'queued' : 'acknowledged',
                  ...(!pending && canonical
                    ? {
                        createdAt: canonical.created_at,
                        publishedAt: canonical.published_at,
                        isDraft: canonical.is_draft === 1,
                      }
                    : {}),
                },
          );
        };
        if (cancelled) {
          return;
        }
        unsubscribe = delivery.subscribeMutationDelivery((event) => {
          if (event.tableName === 'board_climbs') {
            void refresh().catch(() => undefined);
          }
        });
        return refresh();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [board.boardName, savedClimbUuid]);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [publishDuplicateError, setPublishDuplicateError] = useState<PublishDuplicateError | null>(null);
  // Payload signature at the last SUCCESSFUL explicit save, and at the last
  // FAILED one. Both are compared against the live signature below, which is how
  // "edited since you saved" and "that save failed" stay true without a timer.
  // Inline "Start over?" confirm, rendered as sheet content — see handleNewClimb.
  const [pendingNewClimb, setPendingNewClimb] = useState(false);
  // Bumped once per blank climb that ACTUALLY starts, so chrome can react to a
  // new climb rather than to the intent to start one. `handleNewClimb` only
  // raises the confirmation when there is unsaved work, and that confirmation
  // can be cancelled — anything keyed on the press instead of this fires for a
  // climb that never changed. The create drawer drops the board zoom on it.
  const [blankClimbEpoch, setBlankClimbEpoch] = useState(0);

  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [savedSignatureUnknown, setSavedSignatureUnknown] = useState(false);
  const [failedSignature, setFailedSignature] = useState<string | null>(null);
  // State updates do not become visible until React renders again. These refs
  // close the same-tick race between Save and Start new (or two quick taps).
  const saveInFlightRef = useRef(false);
  // The receipt of an edit whose reply may have been lost (#8591). A retry of the
  // same wire input on the same account reuses its id, so the server
  // acknowledges the committed edit instead of applying it twice. A create has
  // its own key: `pendingClimbUuid`, replayed by the server.
  const pendingUpdateRef = useRef<{
    payload: string;
    authGeneration: number;
    clientMutationId: string;
    startedOnline: boolean;
  } | null>(null);
  const startNewInFlightRef = useRef(false);

  useEffect(() => {
    setSelectedBrush((currentBrush) => {
      if (currentBrush === 'OFF') {
        return currentBrush;
      }
      const supportedRoles = getPaintRoles(board.boardName);
      return supportedRoles.includes(currentBrush) ? currentBrush : (supportedRoles[0] ?? 'HAND');
    });
  }, [board.boardName]);

  // A cold entry gains its wall UUID after the registry loads. Maintenance
  // changes the render token but deliberately keeps the same authoring slot.
  const draftKey = useMemo(() => createClimbDraftKey(board), [board, sprayWallToken]);

  // ---- One deterministic autosave slot per authoring mode. ----
  // Identity now lives in the KEY, which is why autosave no longer has to be
  // switched off outside the plain-new case. It used to be, because the slot key
  // carried board config only: a fork or an edit writing it would clobber a real
  // new-climb WIP and resurface as a phantom. The cost of that boolean was that
  // editing a draft, remixing a climb, and everything after the first Save had no
  // autosave at all — the three states where losing work hurts most.
  //   new  → `<board>:<layout>:<size>:<sets>:<angle>`  (string UNCHANGED, so
  //          drafts already on devices keep restoring — no migration)
  //   edit → `edit:<boardType>:<uuid>`   (reopening that climb finds it)
  //   fork → `fork:<boardKey>`           (a plain-new mount falls back to it)
  const autosaveSlotKey = useMemo(() => {
    if (isEditing && editClimbUuid) {
      return createClimbEditDraftKey(board.boardName, editClimbUuid);
    }
    if (isForking) {
      return createClimbForkDraftKey(draftKey);
    }
    return draftKey;
  }, [isEditing, editClimbUuid, isForking, board.boardName, draftKey]);

  // Forks seed from another climb's frames, so there is nothing to restore.
  // Edit mode DOES restore, but inside the seed effect below — after the server
  // copy lands, never before it.
  const skipRestoreRef = useRef(isForking);
  const restoredRef = useRef(false);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  // Stable provisional queue-item uuid for an unsaved WIP, so re-tapping "Set as
  // active" updates the same queue slot instead of appending a new item each tap.
  const previewUuidRef = useRef<string | null>(null);
  if (!previewUuidRef.current) {
    previewUuidRef.current = randomUUID();
  }
  // Tracked so the just-saved confirmation timer is cleared on unmount.
  const justSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const markRestored = useCallback(() => {
    restoredRef.current = true;
    if (mountedRef.current) {
      setRestoreEpoch((epoch) => epoch + 1);
    }
  }, []);
  useEffect(
    () => () => {
      mountedRef.current = false;
      if (justSavedTimerRef.current) {
        clearTimeout(justSavedTimerRef.current);
      }
    },
    [],
  );

  // ---- Keep the saved-climb row when the working angle changes. ----
  // The screen key (createClimbScreenKey) deliberately excludes `angle`, so a
  // working-angle change (the climber's own, or a session sync) keeps this hook
  // mounted with its paint. The climb is still the same climb: it stays linked to
  // the row it was saved as, and the saved copy is marked stale so the next save
  // (the background autosave for a draft) moves that row to the new angle with
  // updateClimb. Dropping the link instead made the next autosave create a second
  // draft of the same climb.
  const lastAngleRef = useRef(board.angle);
  useEffect(() => {
    if (lastAngleRef.current === board.angle) {
      return;
    }
    lastAngleRef.current = board.angle;
    setPublishDuplicateError(null);
    if (savedClimbRef.current) {
      setSavedSignatureUnknown(true);
    }
  }, [board.angle]);

  // ---- Edit mode: fetch the climb and seed the editor once. ----
  const editVariables = useMemo(
    () =>
      isEditing && editClimbUuid
        ? {
            boardName: board.boardName,
            layoutId: board.layoutId,
            sizeId: board.sizeId,
            setIds: board.setIds,
            angle: board.angle,
            climbUuid: editClimbUuid,
          }
        : null,
    [isEditing, editClimbUuid, board],
  );
  const { data: editClimb, isError: editClimbFailed } = useClimb(editVariables);

  // The climb the link asked to edit does not fit the wall the link opened.
  //
  // Hold ids are size-relative on Woods — the 8x10 numbers its holds 0-484 and
  // the 12x12 its own 0-893 — so every 8x10 climb "fits" a 12x12 by id and would
  // seed the editor with a completely different set of holds, then save that back
  // over the original. `compatible_size_ids` is the column that tells them apart
  // (`canAddClimbToBoard` rule 5); a row that carries none imposes no constraint,
  // exactly as it does for the queue.
  const editSizeMismatch =
    editClimb != null && editClimb.compatibleSizeIds != null && !editClimb.compatibleSizeIds.includes(board.sizeId);

  // Apply a stored working copy over whatever the editor currently holds.
  const applyStoredDraft = useCallback(
    (draft: CreateClimbDraft) => {
      if (typeof draft.pendingClimbUuid === 'string' && /^[0-9A-F]{32}$/.test(draft.pendingClimbUuid)) {
        previewUuidRef.current = draft.pendingClimbUuid;
      }
      let restoredFrameCount = 0;
      try {
        const restoredFrames = draft.framesJson
          ? (JSON.parse(draft.framesJson) as Parameters<typeof restoreWorkingFrames>[0])
          : [JSON.parse(draft.holdsJson) as Parameters<typeof restoreWorkingFrames>[0][number]];
        restoreWorkingFrames(restoredFrames);
        restoredFrameCount = restoredFrames.length;
      } catch {
        // Corrupt holds payload — keep whatever is already loaded.
      }
      setName(draft.name);
      setDescription(usesNoMatchDescription ? withNoMatch(draft.description, false) : draft.description);
      // Explicit flag first; the description sniff only reaches slots written
      // before the flag existed, which were all Aurora-convention anyway.
      setNoMatch(draft.noMatch ?? (usesNoMatchDescription && isNoMatchClimb(draft.description)));
      setNoKickboard(draft.noKickboard ?? false);
      // Raw setters: a stored slot is one coherent rule set written by this same
      // editor, so re-running the exclusivity rules over it would only reorder
      // what it already agreed on. Campus still wins if an old slot somehow
      // carries both — the stricter rule, same as everywhere else.
      setCampusState(draft.campus ?? false);
      setAnyFeetState(!draft.campus && (draft.anyFeet ?? false));
      setIsDraft(draft.isDraft);
      // A restored slot brings its own paint AND its own rules, so the feet rule
      // must treat this as the session's starting point rather than a change.
      previousHasFeetRef.current = null;
      // Explicit flag first, then infer from the restored frames: a slot written
      // before route mode existed carries no flag but may well carry a route.
      setRouteMode(draft.routeMode ?? restoredFrameCount > 1);
      setFramesPaceMs(resolveStoredPaceMs(draft.framesPaceMs));
    },
    [restoreWorkingFrames, usesNoMatchDescription],
  );

  type EditFailureRestoreState = 'idle' | 'loading' | 'found' | 'empty';
  const editFailureRestoreStateRef = useRef<EditFailureRestoreState>('idle');
  const emptyFailureBaselineSignatureRef = useRef<string | null>(null);
  const [editFailureRestoreState, setEditFailureRestoreState] = useState<EditFailureRestoreState>('idle');
  const editSeededRef = useRef(false);

  // A failed edit query must restore the existing edit slot BEFORE opening the
  // autosave gate. Otherwise the blank editor's first change overwrites the
  // only durable copy. Keep the result as state so a later successful retry can
  // attach the server row without racing or replacing the restored editor.
  useEffect(() => {
    if (
      !isEditing ||
      !editClimbUuid ||
      !editClimbFailed ||
      editSeededRef.current ||
      editFailureRestoreStateRef.current !== 'idle'
    ) {
      return;
    }
    editFailureRestoreStateRef.current = 'loading';
    setEditFailureRestoreState('loading');
    const signatureBeforeRestore = payloadSignatureRef.current;
    void loadDraft(createClimbEditDraftKey(board.boardName, editClimbUuid))
      .then((storedDraft) => {
        if (!storedDraft) {
          emptyFailureBaselineSignatureRef.current = signatureBeforeRestore;
          editFailureRestoreStateRef.current = 'empty';
          setEditFailureRestoreState('empty');
          return;
        }
        if (payloadSignatureRef.current === signatureBeforeRestore) {
          applyStoredDraft(storedDraft);
        }
        const restoredSavedClimb = parseSavedClimbSnapshot(storedDraft.savedClimbJson) ?? {
          uuid: editClimbUuid,
          boardType: board.boardName,
          createdAt: null,
          publishedAt: null,
          isDraft: storedDraft.isDraft,
        };
        setSavedClimb(restoredSavedClimb);
        setSavedSignature(withoutStoredGrade(storedDraft.savedPayloadSignature) ?? null);
        setSavedSignatureUnknown(storedDraft.savedPayloadSignature === undefined);
        editFailureRestoreStateRef.current = 'found';
        setEditFailureRestoreState('found');
      })
      .catch(() => {
        emptyFailureBaselineSignatureRef.current = signatureBeforeRestore;
        editFailureRestoreStateRef.current = 'empty';
        setEditFailureRestoreState('empty');
      })
      .finally(() => {
        markRestored();
      });
  }, [isEditing, editClimbUuid, editClimbFailed, board.boardName, applyStoredDraft, markRestored]);

  useEffect(() => {
    if (!editClimb || editSizeMismatch || editSeededRef.current || editFailureRestoreState === 'loading') {
      return;
    }
    editSeededRef.current = true;
    const serverFrames = buildInitialFrames(editClimb.frames, board.boardName);
    const serverDescription = usesNoMatchDescription
      ? withNoMatch(editClimb.description ?? '', false)
      : (editClimb.description ?? '');
    // Structured flag first, description sniff only when the row carries no
    // characteristics array at all — same rule as the fork seed above.
    const serverNoMatch = editClimb.characteristics
      ? isNoMatch(editClimb.characteristics)
      : usesNoMatchDescription && isNoMatchClimb(editClimb.description);
    const serverNoKickboard = isNoKickboard(editClimb.characteristics);
    const serverCampus = isCampus(editClimb.characteristics);
    const serverAnyFeet = !serverCampus && isAnyFeet(editClimb.characteristics);
    const serverIsDraft = editClimb.is_draft ?? false;
    // 0/null mean "never authored" and play at the default, so that is what the
    // control opens on. Preserved as stored otherwise — see `resolveStoredPaceMs`.
    const serverPaceMs = resolveStoredPaceMs(editClimb.framesPace);
    const serverSignature = createPayloadSignature({
      holdsJson: JSON.stringify(serverFrames[0] ?? {}),
      framesJson: JSON.stringify(serverFrames),
      name: editClimb.name,
      description: serverDescription,
      noMatch: serverNoMatch,
      noKickboard: serverNoKickboard,
      campus: serverCampus,
      anyFeet: serverAnyFeet,
      isDraft: serverIsDraft,
      // Signed by the same rule the live signature uses — the pace this payload
      // would PUBLISH. A single-frame row carrying a stray pace publishes none,
      // so counting it here would make the two sides disagree forever and the
      // climb read as permanently edited.
      framesPaceMs: serverFrames.length > 1 ? serverPaceMs : DEFAULT_PACE_MS,
    });
    const serverSnapshot: SavedClimbSnapshot = {
      uuid: editClimb.uuid,
      controllerRouteUuid: editClimb.controllerRouteUuid ?? null,
      boardType: board.boardName,
      createdAt: editClimb.created_at ?? null,
      publishedAt: editClimb.published_at ?? null,
      isDraft: serverIsDraft,
      ...(editClimb.localWritePending ? { delivery: 'queued' as const } : {}),
    };
    setSavedClimb(serverSnapshot);
    setFramesPaceMs(serverPaceMs);
    setRouteMode(serverFrames.length > 1);
    setSavedSignature(serverSignature);
    setSavedSignatureUnknown(false);
    // Outside the reseed guard below: the row's MoonBoard method belongs to the
    // ROW, not to the working copy, so it applies even when a restored phone
    // copy wins the editor.
    setSeededMethod(getMoonBoardMethod(editClimb.characteristics));

    // The failure path already restored the phone copy. A retry may attach the
    // authoritative server identity and baseline, but must never reseed the
    // editor and wipe edits made while offline.
    const editedAfterEmptyFailure =
      editFailureRestoreState === 'empty' &&
      emptyFailureBaselineSignatureRef.current !== null &&
      payloadSignatureRef.current !== emptyFailureBaselineSignatureRef.current;
    if (editFailureRestoreState === 'found' || editedAfterEmptyFailure) {
      markRestored();
      return;
    }

    loadFrames(serverFrames);
    setName(editClimb.name);
    setDescription(serverDescription);
    setNoMatch(serverNoMatch);
    setNoKickboard(serverNoKickboard);
    setCampusState(serverCampus);
    setAnyFeetState(serverAnyFeet);
    setIsDraft(serverIsDraft);
    // The server copy is this session's starting point for the feet rule too.
    previousHasFeetRef.current = null;

    // ORDERING IS LOAD-BEARING. The `edit:` slot is applied OVER the server copy,
    // and `restoredRef` opens only once that has resolved. Set it any earlier and
    // the next debounce tick writes the freshly fetched SERVER copy into the slot,
    // destroying exactly the unflushed edits this restore exists to recover —
    // silently, while the status line still reads "Draft saved to your account".
    // Pinned by "applies the stored edit slot over the server copy" in
    // use-create-climb-screen-autosave.test.tsx. No cancellation on purpose:
    // `editSeededRef` already makes this run once per mount, and a cancelled
    // restore would leave the gate shut and autosave dead for the whole session.
    void loadDraft(createClimbEditDraftKey(board.boardName, editClimb.uuid))
      .then((storedDraft) => {
        if (storedDraft) {
          applyStoredDraft(storedDraft);
          setSavedSignature(serverSignature);
        }
      })
      .catch(() => {
        // Unreadable slot — the server copy stands.
      })
      .finally(() => {
        markRestored();
      });
  }, [
    editClimb,
    editSizeMismatch,
    editFailureRestoreState,
    board.boardName,
    usesNoMatchDescription,
    loadFrames,
    applyStoredDraft,
    markRestored,
  ]);

  // ---- Local autosave restore on mount (plain new climb). ----
  useEffect(() => {
    // Edit mode restores inside the seed effect above; forks seed from source.
    if (isEditing || skipRestoreRef.current) {
      if (!isEditing) {
        markRestored();
      }
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        let draft = await loadDraft(draftKey);
        // A killed remix session lives in the fork slot, and a cold relaunch can
        // only land on the plain creator (the modal route with `forkFrames` is
        // gone), so this is the only door back to it. Adopt it with a write-first
        // migration: a crash can leave two copies, never zero copies.
        if (!draft) {
          const forkSlotKey = createClimbForkDraftKey(draftKey);
          const forkDraft = await loadDraft(forkSlotKey);
          if (forkDraft) {
            await saveDraft(draftKey, forkDraft);
            draft = forkDraft;
            try {
              await clearDraft(forkSlotKey);
            } catch {
              // The destination is durable and wins on the next mount. Leave it
              // intact even if retiring the source needs another attempt.
            }
          }
        }
        if (cancelled || !draft) {
          return;
        }
        applyStoredDraft(draft);
        // Re-attach the server row this working copy belongs to, so the next Save
        // UPDATES that climb instead of creating a duplicate in Open drafts.
        const restoredSavedClimb = parseSavedClimbSnapshot(draft.savedClimbJson);
        if (restoredSavedClimb) {
          setSavedClimb(restoredSavedClimb);
          setSavedSignature(withoutStoredGrade(draft.savedPayloadSignature) ?? null);
          setSavedSignatureUnknown(draft.savedPayloadSignature === undefined);
        }
      } catch {
        // Storage failure leaves the editor empty but must not disable autosave
        // for the rest of the session.
      } finally {
        if (!cancelled) {
          markRestored();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // draftKey is stable per screen mount; restore once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Local autosave (debounced). ----
  // Frame 0, NOT the active frame: `holdsJson` is an autosave dep, and playback
  // moves the active frame every tick — at the 500ms debounce under a 750ms pace
  // that is one draft write per frame, each persisting a different holdsJson for
  // the same framesJson. Frame 0 is also what the legacy single-frame restore
  // fallback below actually wants, and it is invariant under frame navigation,
  // which is what makes it agree with the `serverFrames[0]` draft baseline.
  const holdsJson = useMemo(() => JSON.stringify(frames[0] ?? {}), [frames]);
  // The active frame as an absolute single-frame Aurora string — what the board
  // renderer draws. `currentFrameBleString`'s identity already tracks
  // `litUpHoldsMap`, so this recomputes exactly once per paint.
  const currentFramesString = useMemo(() => currentFrameBleString(), [currentFrameBleString]);
  const framesJson = useMemo(() => JSON.stringify(frames), [frames]);
  const hasContent = holdsJson !== '{}' || frameCount > 1 || name.trim() !== '' || description.trim() !== '';

  // Content identity of the working copy. One value serves three jobs: it tells
  // the status line whether there are edits since the last save, it clears a
  // stale save-failure the moment the payload moves, and `handleSave` compares it
  // before and after the round trip so a publish never clears work typed while
  // the mutation was in flight.
  // The `frames_pace` every write path publishes.
  //
  // Null on anything that is not a multi-frame route, and that guard is
  // load-bearing rather than tidiness: `assertWoodsSingleFrame` rejects a
  // non-zero pace outright, so a Woods climb carrying one fails the mutation.
  // A boulder has no gap between frames to pace either, and 0/null both read as
  // "use the default" downstream in `useClimbFrames`.
  //
  // Passed through rather than re-clamped: the authoring slider's 10s ceiling
  // bounds what this control can PRODUCE, not what a climb may hold. An Aurora
  // climb synced with a slower pace keeps it here, so opening one and saving an
  // unrelated edit republishes the pace its setter chose instead of quietly
  // halving it. The two writers are already bounded — `setFramesPace` clamps the
  // control, and the server bounds what it accepts.
  const publishedFramesPace = frameCount > 1 ? Math.round(framesPaceMs) : null;

  const payloadSignature = createPayloadSignature({
    holdsJson,
    framesJson,
    name,
    description,
    noMatch,
    noKickboard,
    campus,
    anyFeet,
    isDraft,
    // The PUBLISHED pace, not the control's raw value: a boulder writes no pace
    // at all, so a leftover one from a spell in route mode must not make two
    // identical boulders look like different payloads.
    framesPaceMs: publishedFramesPace ?? DEFAULT_PACE_MS,
  });
  const payloadSignatureRef = useRef(payloadSignature);
  payloadSignatureRef.current = payloadSignature;
  const hasUnsavedEdits =
    savedClimb != null && (savedSignatureUnknown || (savedSignature !== null && savedSignature !== payloadSignature));

  const savedClimbJson = useMemo(() => (savedClimb ? JSON.stringify(savedClimb) : undefined), [savedClimb]);
  // The create's idempotency key, on every board: it rides the phone slot, so a
  // create whose answer was lost is retried with the same uuid and the server
  // replays it instead of making a second climb.
  const pendingClimbUuid = previewUuidRef.current?.replace(/-/g, '').toUpperCase();

  const draftOrigin = (): CreateClimbDraft['origin'] => {
    if (isEditing) {
      return 'edit';
    }
    return isForking ? 'fork' : 'new';
  };
  const origin = draftOrigin();
  const autosaveDraft = useMemo<CreateClimbDraft>(
    () => ({
      pendingClimbUuid,
      holdsJson,
      framesJson,
      name,
      // The slot keeps the description the user actually typed and the rule as
      // its own flag. Encoding the rule into the prose was only ever an Aurora
      // wire convention, and re-parsing it on restore made "No match" the first
      // word of a description a rule the climber never set.
      description,
      noMatch,
      isDraft,
      noKickboard,
      campus,
      anyFeet,
      routeMode,
      framesPaceMs,
      savedClimbJson,
      savedPayloadSignature: savedSignature ?? undefined,
      origin,
      updatedAtMs: Date.now(),
    }),
    [
      pendingClimbUuid,
      holdsJson,
      framesJson,
      name,
      description,
      noMatch,
      noKickboard,
      campus,
      anyFeet,
      routeMode,
      framesPaceMs,
      isDraft,
      savedClimbJson,
      savedSignature,
      origin,
    ],
  );
  const autosaveDraftRef = useRef(autosaveDraft);
  autosaveDraftRef.current = autosaveDraft;

  const { discard: discardAutosaveSlot, persist: persistAutosaveSlot } = useCreateClimbAutosave({
    slotKey: autosaveSlotKey,
    draft: autosaveDraft,
    // Server-link metadata is written explicitly on Save. Only content changes
    // re-arm the debounce, avoiding a redundant second write after Save.
    draftSignature: payloadSignature,
    hasContent,
    restoredRef,
    restoreEpoch,
  });

  // ---- Route playback (preview the moves before publishing). ----
  const playback = useCreateClimbPlayback({
    frames,
    boardName: board.boardName,
    currentFrameIndex,
    goToFrame,
    paceMs: framesPaceMs,
  });

  // True once Set-Active handed the route to the queue. The auto-sender then
  // owns the wall and lights the whole route, so the creator stands its own
  // writers down rather than fighting it a frame at a time — and the transport
  // swaps its frame counter for an "On the wall" chip, because "2 / 3" over a
  // fully-lit wall is worse than no counter at all. Any edit or transport press
  // takes the wall back.
  const [handedOff, setHandedOff] = useState(false);
  // A Put on board still waiting (on the first save, or on a connect) is the
  // older ask: an edit or a transport press after it takes the wall back, so
  // the put is dropped and the live preview keeps the wall. The save itself
  // still runs (`putOnWall`). `requiresLink`: the put was made to light this
  // phone's link, so losing the link drops it too.
  const [putOnWallQueued, setPutOnWallQueued] = useState<{ quiet: boolean; requiresLink: boolean } | null>(null);
  const [putAfterConnect, setPutAfterConnect] = useState(false);
  const reclaimWall = useCallback(() => {
    setHandedOff(false);
    setPutOnWallQueued(null);
    setPutAfterConnect(false);
  }, []);

  // ---- Painting + role assignment. ----
  // A tap sets the tapped hold straight to the selected brush — cycling only
  // kicks in when the tap can't just do that: re-tapping the same hold with
  // the same brush still selected (so repeated taps walk the role list
  // instead of re-confirming the first one over and over), or the brush's
  // role has no room left (2 starts/finishes already placed, or a foot piece
  // on a "campus" climb), where setting directly would silently no-op. Reset
  // on any other tap — a different hold, or the same hold after switching
  // brushes — so switching to Foot and tapping a start hold sets it to Foot
  // outright rather than resuming wherever the last cycle left off.
  const lastPaintRef = useRef<{ holdId: number; brush: BrushRole } | null>(null);
  const handlePaint = useCallback(
    (holdId: number) => {
      reclaimWall();
      const currentState = litUpHoldsMap[holdId]?.state ?? 'OFF';
      // `lastPaintRef` itself is never cleared on a brush switch — only this
      // equality check gates it — so tapping X under brush A, switching to
      // brush B (without tapping), then switching back to A and tapping X
      // again still counts as "last tapped under A" and resumes that cycle.
      // Deliberate: it's still true that X is the last hold tapped while A was
      // the active role.
      const isContinuingCycle =
        lastPaintRef.current?.holdId === holdId && lastPaintRef.current?.brush === selectedBrush;
      const atCapacity = computeRoleCapacity(litUpHoldsMap, holdId, campus);
      const brushAtCapacity = selectedBrush !== 'OFF' && !!atCapacity[selectedBrush];
      const nextState =
        isContinuingCycle || brushAtCapacity
          ? getNextBrushRole(board.boardName, currentState, selectedBrush, atCapacity)
          : selectedBrush;
      setHoldState(holdId, nextState);
      lastPaintRef.current = { holdId, brush: selectedBrush };
    },
    [setHoldState, selectedBrush, litUpHoldsMap, board.boardName, campus, reclaimWall],
  );

  // A hold-role cycle only makes sense while staying on the same frame —
  // switching frames (nav, duplicate, delete) starts a fresh tapping context.
  useEffect(() => {
    lastPaintRef.current = null;
  }, [currentFrameIndex, frameCount]);

  const handleAssignRole = useCallback(
    (holdId: number, role: BrushRole) => {
      reclaimWall();
      setHoldState(holdId, role);
      // The long-press role sheet is a direct assignment, not a tap — clear
      // any in-progress cycle so a follow-up tap on this hold starts fresh
      // instead of resuming wherever the sheet left it.
      lastPaintRef.current = null;
    },
    [setHoldState, reclaimWall],
  );

  // Editing or touching the transport takes the wall back from the queue.
  const handleDuplicateFrame = useCallback(() => {
    reclaimWall();
    duplicateFrame();
  }, [duplicateFrame, reclaimWall]);

  // Counts deletes rather than letting the announcer infer one from the frame
  // count falling. Three other things lower that count — "Start a new climb" and
  // "Clear holds" both RESET to a single empty frame, and undoing an add walks it
  // back — and every one of them would have announced "Frame deleted".
  const [frameDeletions, setFrameDeletions] = useState(0);
  const handleDeleteFrame = useCallback(() => {
    // Mirrors the reducer's own `length <= 1` refusal. The button is disabled
    // there, but a counter that ticks for a delete that did not happen would
    // announce a phantom one.
    if (frameCount <= 1) {
      return;
    }
    // Stop the clock first. Delete used to be two taps deep in a menu; it is one
    // tap beside the strip now, and while playback runs the active index moves
    // on its own — so the frame that went would be whichever the clock had
    // reached, not the one the button named when the setter read it.
    playback.pause();
    reclaimWall();
    deleteFrame();
    setFrameDeletions((count) => count + 1);
  }, [deleteFrame, reclaimWall, frameCount, playback]);

  // Undo/redo change what the wall should show as surely as a paint stroke does,
  // so they take the wall back too. Without this, undoing a hold after Set Active
  // left the queue's union lit while the editor showed something else.
  const handleUndo = useCallback(() => {
    reclaimWall();
    undo();
  }, [undo, reclaimWall]);

  const handleRedo = useCallback(() => {
    reclaimWall();
    redo();
  }, [redo, reclaimWall]);

  const playbackPlay = playback.play;
  const playbackPause = playback.pause;
  const playbackSeek = playback.seek;

  const handlePlay = useCallback(() => {
    reclaimWall();
    playbackPlay();
  }, [playbackPlay, reclaimWall]);

  const handleSeek = useCallback(
    (index: number) => {
      reclaimWall();
      playbackSeek(index);
    },
    [playbackSeek, reclaimWall],
  );

  const playbackControls = useMemo(
    () => ({
      isPlaying: playback.isPlaying,
      paceMs: playback.paceMs,
      play: handlePlay,
      pause: playbackPause,
      seek: handleSeek,
    }),
    [playback.isPlaying, playback.paceMs, playbackPause, handlePlay, handleSeek],
  );

  // ---- Clear holds vs. start a new climb. ----
  // These were one button doing both jobs behind a trash can labelled "Clear
  // holds": it also wiped the name, the description and the on-device slot, none
  // of which undo restores. Split so the label, the glyph and the behaviour agree.

  /** Empty this frame's holds. Undoable through the reducer; touches nothing else. */
  const handleClearHolds = useCallback(() => {
    reclaimWall();
    resetHolds();
    lastPaintRef.current = null;
  }, [resetHolds, reclaimWall]);

  const resetToBlankClimb = useCallback(async (): Promise<boolean> => {
    reclaimWall();
    // Drop the working copy THIS session owns — in fork/edit mode that is the
    // `fork:`/`edit:` slot, not the shared new-climb one. Clearing only
    // `draftKey` left an abandoned fork slot behind, which the plain creator's
    // fork fallback would then resurrect as a ghost draft on the next open. A
    // server draft is untouched either way: it lives in board_climbs, not here,
    // so an edit session still leaves its row in Open drafts.
    try {
      await discardAutosaveSlot();
      if (!mountedRef.current) {
        return false;
      }
      setPendingNewClimb(false);
      resetHolds();
      lastPaintRef.current = null;
      setName('');
      setNameMissingTick(0);
      setDescription('');
      setNoMatch(false);
      setNoKickboard(false);
      setCampusState(false);
      setAnyFeetState(defaultAnyFeet(board.boardName));
      previousHasFeetRef.current = null;
      // A blank climb is nobody's remix and nobody's edit, so it inherits no
      // MoonBoard method either — the Any-feet row comes back with it.
      setSeededMethod(null);
      // And it is a boulder, like every fresh climb. Without this the transport
      // stays on a blank single-frame climb the setter never asked to be a
      // route — the boulder-pays-nothing invariant, broken one climb later.
      setRouteMode(false);
      setFramesPaceMs(DEFAULT_PACE_MS);
      setIsDraft(true);
      pendingUpdateRef.current = null;
      setSavedClimb(null);
      setPublishDuplicateError(null);
      setSavedSignature(null);
      setSavedSignatureUnknown(false);
      setFailedSignature(null);
      // Fresh climb identity for the next WIP so its queue item is independent.
      previewUuidRef.current = randomUUID();
      // Inside the try on purpose: a storage failure below leaves the editor
      // and the confirmation intact, so no new climb started and nothing keyed
      // on this should move.
      setBlankClimbEpoch((epoch) => epoch + 1);
      savedClimbRef.current = null;
      createdByAutosaveRef.current = null;
      if (isEditing || isForking) {
        onStartedNewClimb?.();
      }
      return true;
    } catch {
      // Keep the editor and confirmation intact when storage cannot retire the
      // slot. Resetting anyway would let that supposedly abandoned work restore
      // as a ghost draft on the next mount; clearing the in-flight ref below
      // leaves the action retryable.
      return false;
    } finally {
      startNewInFlightRef.current = false;
    }
  }, [resetHolds, discardAutosaveSlot, isEditing, isForking, onStartedNewClimb, reclaimWall, board.boardName]);

  const confirmNewClimb = useCallback(() => {
    if (saveInFlightRef.current || startNewInFlightRef.current || !boardVisibilityRef.current(board)) {
      return;
    }
    startNewInFlightRef.current = true;
    // Discard means the draft too: a climb the account only holds as a draft
    // goes with it. A climb that was ever public is never deleted from here,
    // even hidden again: other climbers may have logged it. It just stays.
    const discarded = savedClimbRef.current;
    void resetToBlankClimb().then((started) => {
      if (!started || !discarded?.isDraft || discarded.publishedAt != null || discarded.delivery === 'queued') {
        return;
      }
      onDiscardServerDraft?.(discarded.uuid);
    });
  }, [resetToBlankClimb, onDiscardServerDraft, board]);

  /**
   * Park this climb and start a blank one. A saved climb keeps its row in Open
   * drafts (only the working slot is dropped), so that case goes straight
   * through. An unsaved one genuinely is not recoverable, so it asks first —
   * INLINE, not through `useConfirm`: a dialog raised from inside this native
   * sheet is invisible on Android and its promise never resolves, which left this
   * button doing nothing at all. See InlineConfirmBanner.
   */
  const handleNewClimb = useCallback(() => {
    if (saveInFlightRef.current || startNewInFlightRef.current) {
      return;
    }
    if (hasContent) {
      setPendingNewClimb(true);
      return;
    }
    startNewInFlightRef.current = true;
    void resetToBlankClimb();
  }, [hasContent, resetToBlankClimb]);

  const cancelNewClimb = useCallback(() => setPendingNewClimb(false), []);

  // Build a minimal Climb the queue can hold for a not-yet-saved or just-saved
  // climb. The mutation input (`ClimbInput`) is a strict subset of Climb, so
  // these placeholder grade fields are never sent to the server — they only
  // satisfy the type and render neutral values in the queue UI.
  //
  // Board identity (boardType/layoutId) is required, not optional: the queue item
  // round-trips through `toClimbInput` to party peers and into the board-presence
  // report, and the BLE auto-sender reads it to tell a board/layout "spill" from a
  // sendable climb. Omitting it left a freshly created climb board-less on the wire —
  // peers received a climb they couldn't place, and the presence row lost its board.
  //
  // Ownership and draft state ride along too (#3927 widened the queue boundary
  // and both subscription selection sets to carry them). Without these the climb
  // you just made lands in the queue as if it belonged to nobody, so the play
  // drawer's owner-only Edit action never appears on your own fresh draft —
  // `computeCanUpdate` reads exactly userId + is_draft + published_at.
  //
  // `saved` is the row to mirror. It defaults to the tracked one, which is right
  // for every caller but the save path: there `setSavedClimb` has only just been
  // called, so the state this closure sees is still the row from BEFORE the save
  // (null on a first save) and a first publish would queue as a draft.
  const buildProvisionalClimb = useCallback(
    (uuid: string, frames: string, saved: SavedClimbSnapshot | null = savedClimb, acceptedSave = false): Climb => ({
      uuid,
      // Quantum controller routes are server-owned and stable. An unsaved WIP
      // must not substitute its provisional climb UUID: the save mutation would
      // return a different route and strand the physical layer on the old ID.
      controllerRouteUuid:
        acceptedSave || (savedSignature === payloadSignature && !saveInFlightRef.current)
          ? (saved?.controllerRouteUuid ?? null)
          : null,
      boardType: board.boardName,
      layoutId: board.layoutId,
      ...(board.boardName === 'woods' ? { compatibleSizeIds: [board.sizeId] } : {}),
      name: name.trim() || t('createClimbForm.draftBadge'),
      frames,
      // The saver's on a new climb, and null until the profile query resolves, so
      // a climb queued during a cold start shows no Edit action until the next
      // save replaces the item. Self-correcting and not worth a queue-item
      // update path; revisit if it shows up in offline-first flows.
      //
      // The ORIGINAL setter's on an edit: the server never rewrites either
      // field on an update.
      ...resolveProvisionalSetter(isEditing ? editClimb : null, profile),
      description,
      // The wall's own angle on a spray board, the caller's everywhere else —
      // the same value Save writes, so "Set as active" queues the climb at the
      // angle it will be published at.
      angle: authoringAngle(board.boardName, board.layoutId, board.angle),
      ascensionist_count: 0,
      difficulty: '',
      quality_average: '0',
      stars: 0,
      difficulty_error: '0',
      benchmark_difficulty: null,
      is_no_match: noMatch,
      characteristics: buildProvisionalCharacteristics(noMatch, noKickboard, campus, anyFeet, rulesAlwaysKnown),
      // Not-yet-saved climbs are drafts by definition; once saved, mirror the
      // tracked row so a published climb doesn't queue as a draft.
      is_draft: saved?.isDraft ?? true,
      ...(saved?.delivery === 'queued' ? { localWritePending: true } : {}),
      published_at: saved?.publishedAt ?? null,
      userAscents: 0,
      userAttempts: 0,
      // No `revisionNumber` / `holdsRevisionNumber`, on purpose (#6023). This
      // climb is what the editor holds, which is not what any saved version
      // holds: unsaved paint, or a save the queue never took (a local
      // set-current for the uuid that is already current is a no-op in the
      // reducer, so a second save leaves the first save's item in place, and
      // `refreshAuthoredClimb` then patches only what the editor authors). A
      // version here would describe holds the editor does not hold.
      framesCount: frameCount,
      // Mirrors what Save writes, so the queue plays a WIP route at the pace the
      // setter dialled rather than at the default. Null on a boulder: 0/null both
      // mean "use the default pace" to `useClimbFrames`, and a one-frame climb has
      // no pace to honour anyway.
      framesPace: publishedFramesPace,
    }),
    [
      name,
      description,
      noMatch,
      noKickboard,
      campus,
      anyFeet,
      rulesAlwaysKnown,
      profile,
      isEditing,
      editClimb,
      savedClimb,
      savedSignature,
      payloadSignature,
      board.angle,
      board.boardName,
      board.layoutId,
      board.sizeId,
      t,
      frameCount,
      publishedFramesPace,
    ],
  );

  // Push the freshly saved climb into the queue as the current climb so the
  // board (and any connected BLE wall) reflects what was just published.
  // Known limitation, peers only: a party peer's copy of a slot that is already
  // in THEIR queue is not rewritten by a re-save. They get the new payload for
  // the current climb from the CurrentClimbChanged broadcast; a mobile queue
  // `updateQueueItem` mutation is the follow-up for the rest.
  const syncSavedToQueue = useCallback(
    (saved: SavedClimbSnapshot, framesString: string) => {
      // Same wall hand-off as Set-Active: the auto-sender now lights the whole
      // route. A draft save leaves the drawer open, so without this the creator's
      // debounced preview would snatch the wall straight back to one frame.
      setHandedOff(true);
      // The snapshot is passed in rather than read off state — see
      // `buildProvisionalClimb`.
      const climb = buildProvisionalClimb(saved.uuid, framesString, saved, true);
      // Marked as a save, not a choice: `Set Active Climb` is otherwise the one
      // deliberate "this climb, now" act, and a save must not count as it.
      setCurrentClimb(climbToQueueItem(climb, { uuid: saved.uuid }), { trigger: 'climb_saved' });
      // `setCurrentClimb` leaves an item that is ALREADY current untouched (the
      // queue reducer's deliberate same-uuid short-circuit) and never rewrites a
      // slot already in the queue. So a second save of the same climb — a draft
      // published, a rename — left the bottom bar and the play drawer showing
      // the copy from the first save, Draft chip included. Only what this editor
      // authors is refreshed: a queued copy's grade and send counts are not this
      // editor's to overwrite with its placeholders.
      refreshAuthoredClimb(saved.uuid, {
        name: climb.name,
        frames: climb.frames,
        description: climb.description,
        is_draft: climb.is_draft,
        localWritePending: saved.delivery === 'queued',
        published_at: climb.published_at,
        is_no_match: climb.is_no_match,
        characteristics: climb.characteristics,
        framesCount: climb.framesCount,
        framesPace: climb.framesPace,
      });
    },
    [buildProvisionalClimb, setCurrentClimb, refreshAuthoredClimb],
  );

  const prepareControlClimb = useCallback(() => {
    const framesString = generateFramesString();
    if (!framesString) {
      return null;
    }
    const uuid = savedClimb?.uuid ?? previewUuidRef.current ?? randomUUID();
    return buildProvisionalClimb(uuid, framesString);
  }, [generateFramesString, savedClimb, buildProvisionalClimb]);
  const commitControlClimb = useCallback(
    (climb: Climb) => {
      // The queue owns the complete route after hand-off; authoring previews stop.
      playbackPause();
      setHandedOff(true);
      setCurrentClimb(climbToQueueItem(climb, { uuid: climb.uuid }));
      // A second Put on board after an edit carries the SAME uuid, which the
      // queue reducer leaves untouched (its same-uuid short-circuit). Without
      // this this phone's queue, its wall's auto-sender (it dedups on the old
      // frames), relights, the player and the Live Activity would all keep the
      // holds from the first press. Same patch as the save sync's.
      //
      // Solo only, like the save sync: the refresh is local. In a crew the
      // server keeps its stored entry for a uuid that is already current, so
      // crewmates (and a crewmate's phone holding the board) still get the
      // first press's holds until a queue-item update mutation exists.
      refreshAuthoredClimb(climb.uuid, {
        name: climb.name,
        frames: climb.frames,
        description: climb.description,
        is_draft: climb.is_draft,
        localWritePending: climb.localWritePending === true,
        published_at: climb.published_at,
        is_no_match: climb.is_no_match,
        characteristics: climb.characteristics,
        framesCount: climb.framesCount,
        framesPace: climb.framesPace,
      });
    },
    [playbackPause, setCurrentClimb, refreshAuthoredClimb],
  );
  const wallControl = useAuthoringWallControl({
    board,
    savedClimb,
    savedTargetCurrent: savedSignature === payloadSignature,
    saveInFlightRef,
    isValid,
    prepareClimb: prepareControlClimb,
    commitClimb: commitControlClimb,
    editSizeMismatch,
    handedOff,
    holdsJson,
    currentFrameBleString,
    playback,
    draftKey,
  });

  // ---- Save state machine. ----
  const editLocked = computeEditLocked(savedClimb);
  const canUpdate = computeCanUpdate(savedClimb, board.boardName);

  const saveState: SaveButtonState = useMemo(() => {
    if (!isAuthenticated) {
      return 'login';
    }
    if (isSaving) {
      return 'saving';
    }
    if (justSaved) {
      return 'justSaved';
    }
    if (editLocked) {
      return 'editLocked';
    }
    return 'ready';
  }, [isAuthenticated, isSaving, justSaved, editLocked]);

  // ---- Is my work safe, and where is it? ----
  // Only the PUBLIC transition needs starts and finishes. Nothing else checks
  // them — not the editor, not SaveClimbInputSchema — so without this a one-hold
  // blob is one tap from being a public climb. A draft needs one hold, as it
  // always has. The header's Save is disabled until the holds meet the bar
  // (CreateDrawer's `climbReady`), and the status line under the tools says what
  // is missing, so a disabled Save is never mute: `publishBlocked` names the
  // start and finish, `noHolds` asks for a first hold.
  // A separate, actionable notice explains removed selections.
  const hasMissingHolds = missingHoldCount > 0;
  // Next needs a start and a finish whatever the climb is now, so the line that
  // names them shows as soon as there is a hold to build on.
  const publishBlocked = !hasMissingHolds && canSave && !canPublish;
  const noHolds = !hasMissingHolds && !canSave;
  const localPersistenceAvailable = isDraftStorageAvailable();
  const saveFailed = failedSignature !== null && failedSignature === payloadSignature;

  const draftStatus: DraftStatusView | null = useMemo(
    () =>
      deriveDraftStatusView(
        {
          hasContent,
          localPersistenceAvailable,
          hasSavedClimb: savedClimb != null,
          waitingToSync: savedClimb?.delivery === 'queued',
          hasUnsavedEdits,
          saveFailed,
          publishBlocked,
          isDraft,
          signedOut: !isAuthenticated,
          noHolds,
        },
        t,
      ),
    [
      hasContent,
      localPersistenceAvailable,
      savedClimb,
      hasUnsavedEdits,
      saveFailed,
      publishBlocked,
      isDraft,
      isAuthenticated,
      noHolds,
      t,
    ],
  );

  // Signal the screen should focus the header name field (e.g. on a save with
  // no name yet). The name input lives in the drawer header, not a settings sheet.

  const [focusNameSignal, setFocusNameSignal] = useState(0);
  // Save with no name focuses the field AND says why, in a line under the
  // header. Cleared as soon as the name changes, so it never outlives the fix.
  // A counter, not a flag: every blank Save tap bumps it so the hint announces
  // again. 0 means hidden.
  const [nameMissingTick, setNameMissingTick] = useState(0);
  const nameMissingHint = nameMissingTick > 0;
  const requestFocusName = useCallback(() => {
    setFocusNameSignal((value) => value + 1);
    setNameMissingTick((value) => value + 1);
  }, []);
  // Same test as the Save gate: whitespace alone does not answer the hint.
  const nameFilled = name.trim() !== '';
  useEffect(() => {
    if (nameFilled) {
      setNameMissingTick(0);
    }
  }, [name, nameFilled]);

  const autosaveInFlightRef = useRef<Promise<boolean> | null>(null);
  // "Draft N", numbered once per editing session so every autosave sends the
  // same name. Only ever sent: the editor's own name field stays empty, so the
  // climber still names the climb before it goes public.
  const ownDraftCountRef = useRef(ownDraftCount);
  ownDraftCountRef.current = ownDraftCount;
  const autoDraftNumberRef = useRef<number | null>(null);
  const formatAutoDraftName = useCallback(
    (draftNumber: number) => t('mobile.create.wizard.autoName', { number: draftNumber }),
    [t],
  );

  /**
   * Save the working copy to the account.
   *
   * `target` is the visibility the climber picked in the Save sheet: `published`
   * goes public, `draft` keeps it to the climber (on a published climb inside its
   * 24 hours, that hides it again). Omitted, it keeps whatever the climb is now.
   *
   * `silent` is the background autosave: no toast, no queue update, no sign-in
   * redirect and no busy Save button. Drafts only.
   *
   * Resolves true when the account took the write.
   */
  const handleSave = useCallback(
    async (target?: SaveTarget, { silent = false }: { silent?: boolean } = {}): Promise<boolean> => {
      if (startNewInFlightRef.current) {
        return false;
      }
      if (!silent && autosaveInFlightRef.current) {
        // A background save is mid-flight: let it land, then update the row it
        // made instead of racing it to create a second one.
        await autosaveInFlightRef.current.catch(() => false);
      }
      if (saveInFlightRef.current || startNewInFlightRef.current) {
        return false;
      }
      if (!isAuthenticated) {
        if (!silent) {
          router.push('/auth/login');
        }
        return false;
      }
      const currentSaved = savedClimbRef.current;
      if (computeEditLocked(currentSaved)) {
        return false;
      }
      const targetIsDraft = target === undefined ? isDraft : target === 'draft';
      if (silent && !targetIsDraft) {
        return false;
      }
      // Drafts stay cheap; publishing needs a start and a finish. No grade: on a
      // spray wall the first ascent grades the climb (#5971).
      if (targetIsDraft ? !canSave : !canPublish) {
        return false;
      }
      const trimmedName = name.trim();
      // Public needs a name the climber chose. An automatic "Draft 3" is not one.
      if (!targetIsDraft && (trimmedName === '' || isAutoDraftName(trimmedName, formatAutoDraftName))) {
        if (!silent) {
          requestFocusName();
        }
        return false;
      }
      if (trimmedName === '' && autoDraftNumberRef.current === null) {
        autoDraftNumberRef.current = nextAutoDraftNumber(ownDraftCountRef.current);
      }
      const savedName =
        trimmedName !== '' ? trimmedName : formatAutoDraftName(autoDraftNumberRef.current ?? nextAutoDraftNumber(0));

      saveInFlightRef.current = true;
      if (!silent) {
        // Stop the transport before the save pushes the climb into the queue — a
        // running clock would race the auto-sender for the wall.
        playbackPause();
        setIsSaving(true);
        setPublishDuplicateError(null);
      }
      // Captured BEFORE the mutation fires. Anything typed during the round trip
      // moves the live signature, and both the slot clear and the "saved" status
      // below check that before acting on a stale result. The stored baseline is
      // the same payload at the visibility being written, so picking Public in
      // the sheet does not read as an unsaved edit afterwards.
      const liveSignatureAtSave = payloadSignatureRef.current;
      const authGeneration = captureAuthCredentialGeneration();
      const signatureAtSave = withDraftFlag(liveSignatureAtSave, targetIsDraft);
      const frames = generateFramesString();
      // Encode the no-match marker into the description only at save time, and only
      // on the boards whose wire format uses it. `noMatch` also rides the payload as
      // its own field, which is what the code-driven boards go on.
      const fullDescription = usesNoMatchDescription ? withNoMatch(description, noMatch) : description;
      // The reducer removes OFF-state holds from the map, so key count equals
      // web's `totalHolds` (non-OFF hold count, used in Climb Created events).
      const holdCount = Object.keys(litUpHoldsMap).length;
      // Web sends the human-readable layout name (`boardDetails.layout_name || ''`)
      // for `boardLayout`; mobile only carries the numeric layout id, so resolve it
      // to the same name via the shared board-constants table. PostHog groups by
      // exact value, so the string must match web for these create-climb events.
      const boardLayout = getLayoutName(board.boardName, board.layoutId);
      const characteristics = buildToggleableCharacteristics(noKickboard, campus);
      // A spray wall does not adjust, so the climb is set at the WALL's angle, not
      // at whatever the route params carried — `assertSprayAngleMatchesWall` rejects
      // any other outright. A no-op on every catalogue board.
      const savedAngle = authoringAngle(board.boardName, board.layoutId, board.angle);
      // The share-link capability for an unlisted wall; ignored by the server when
      // the caller is the owner or a gym member, `undefined` off a spray wall.
      const sprayWallUuid = sprayWallUuidFor(board.boardName, board.layoutId);
      const canUpdateSaved = computeCanUpdate(currentSaved, board.boardName);
      let nextSavedClimb: SavedClimbSnapshot | null = null;
      try {
        if (board.boardName === 'quantum' && !onlineManager.isOnline()) {
          await persistAutosaveSlot(autosaveDraftRef.current);
          if (!silent) {
            showToast(t('mobile.create.autosave.keptToast'), 'info');
          }
          return false;
        }
        if ((pendingClimbUuid && !currentSaved) || board.boardName === 'quantum') {
          await persistAutosaveSlot({ ...autosaveDraftRef.current, pendingClimbUuid });
        }
        if (!boardVisibilityRef.current(board)) {
          return false;
        }
        if (canUpdateSaved && currentSaved) {
          if (!isAuthCredentialGenerationCurrent(authGeneration)) {
            return false;
          }
          const input: UpdateClimbInput = {
            uuid: currentSaved.uuid,
            boardType: board.boardName,
            name: savedName,
            description: fullDescription,
            frames,
            angle: savedAngle,
            // The size the editor painted on. Immutable server-side for a board
            // whose hold ids are size-relative (Woods); sent on every update so the
            // server can reject a mismatch outright instead of rewriting a climb
            // against the wrong wall.
            sizeId: board.sizeId,
            framesCount: frameCount,
            framesPace: publishedFramesPace ?? 0,
            isDraft: targetIsDraft,
            characteristics,
            // Explicit booleans, never null: an omitted flag PRESERVES whatever the
            // row has, and the editor's switches are the whole desired state. Sending
            // `false` is how a rule gets turned back off.
            noMatch,
            anyFeet,
            sprayWallUuid,
          };
          // A lost reply can follow a committed edit. Reuse its receipt id only
          // for the same wire input and account, so a retry acknowledges that
          // edit without overwriting changes or announcing a second publish.
          const payload = JSON.stringify(input);
          const previous = pendingUpdateRef.current;
          const pending =
            previous?.payload === payload && previous.authGeneration === authGeneration
              ? previous
              : { payload, authGeneration, clientMutationId: randomUUID(), startedOnline: false };
          pendingUpdateRef.current = pending;
          const result = await updateClimb({
            ...input,
            clientMutationId: pending.clientMutationId,
            onlineAttempt: {
              retry: pending.startedOnline,
              onStart: () => {
                pending.startedOnline = true;
              },
            },
            ...(board.boardName === 'quantum' ? { editorBoard: board } : {}),
          });
          if (!isAuthCredentialGenerationCurrent(authGeneration)) {
            return false;
          }
          nextSavedClimb = {
            uuid: result.uuid,
            controllerRouteUuid: currentSaved.controllerRouteUuid ?? null,
            boardType: board.boardName,
            createdAt: result.createdAt ?? currentSaved.createdAt,
            publishedAt: result.publishedAt ?? currentSaved.publishedAt,
            isDraft: result.isDraft ?? targetIsDraft,
            delivery: result.delivery,
          };
          savedClimbRef.current = nextSavedClimb;
          setSavedClimb(nextSavedClimb);
          // An autosave of a draft is not an edit anybody chose to make, so it
          // stays out of the event; only the climber's own Save counts.
          if (!silent) {
            if (createdByAutosaveRef.current === currentSaved.uuid) {
              // The first Save the climber chose for a climb autosave created:
              // this is when it counts as created.
              createdByAutosaveRef.current = null;
              track(SHARED_EVENTS.ClimbCreated, {
                boardLayout,
                ...boardTypeProperty(board.boardName),
                isDraft: nextSavedClimb.isDraft,
                holdCount,
              });
            } else {
              const publishedFromDraft = currentSaved.isDraft && !nextSavedClimb.isDraft;
              // Match web's schema (create-climb-form.tsx) so PostHog funnels that
              // group by these props line up across platforms, plus how a draft
              // went public. `boardLayout` is the resolved layout NAME.
              track(SHARED_EVENTS.ClimbUpdated, {
                boardLayout,
                isDraft: nextSavedClimb.isDraft,
                holdCount,
                publishedFromDraft,
                draftAgeHours: publishedFromDraft ? draftAgeHours(currentSaved.createdAt) : null,
              });
            }
            syncSavedToQueue(nextSavedClimb, frames);
          }
        } else {
          const result = await saveClimb({
            ...(pendingClimbUuid ? { uuid: pendingClimbUuid } : {}),
            ...(board.boardName === 'quantum'
              ? { editorBoard: board }
              : { layout_id: board.layoutId, size_id: board.sizeId }),
            name: savedName,
            description: fullDescription,
            is_draft: targetIsDraft,
            frames,
            frames_count: frameCount,
            frames_pace: publishedFramesPace ?? 0,
            angle: savedAngle,
            characteristics,
            no_match: noMatch,
            any_feet: anyFeet,
            spray_wall_uuid: sprayWallUuid,
          });
          nextSavedClimb = {
            uuid: result.uuid,
            controllerRouteUuid: result.controllerRouteUuid ?? null,
            boardType: board.boardName,
            createdAt: result.createdAt ?? null,
            publishedAt: result.publishedAt ?? null,
            isDraft: result.isDraft ?? targetIsDraft,
            delivery: result.delivery,
          };
          savedClimbRef.current = nextSavedClimb;
          setSavedClimb(nextSavedClimb);
          // Web's schema (create-climb-form.tsx, see ClimbUpdated above) plus
          // `boardType`: `boardLayout` is the empty string for a spray wall, whose
          // layout is not in the static table, so it cannot say which board.
          // A silent autosave is not a climb anybody chose to create yet: the
          // event waits for the climber's own Save (Draft or Public).
          if (silent) {
            createdByAutosaveRef.current = nextSavedClimb.uuid;
          } else {
            track(SHARED_EVENTS.ClimbCreated, {
              boardLayout,
              ...boardTypeProperty(board.boardName),
              isDraft: targetIsDraft,
              holdCount,
            });
            syncSavedToQueue(nextSavedClimb, frames);
          }
        }
        setIsDraft(nextSavedClimb.isDraft);
        // ---- What happens to the on-device working copy. ----
        // The slot IS the working copy, and only a PUBLISH retires it — under a
        // compare-and-clear, so anything typed during the round trip survives.
        const payloadChangedDuringSave = payloadSignatureRef.current !== liveSignatureAtSave;
        const updatedSavedRow = canUpdateSaved && currentSaved != null;
        const serverAcknowledgedEdit = updatedSavedRow && nextSavedClimb.delivery !== 'queued';
        let localDraftUpdateFailed = false;
        try {
          if (targetIsDraft || payloadChangedDuringSave) {
            // The explicit linked write is authoritative. Retire any older debounce
            // first so it cannot finish later and overwrite the server-row link or
            // the payload baseline this save just established.
            await persistAutosaveSlot(
              {
                ...autosaveDraftRef.current,
                isDraft: nextSavedClimb.isDraft,
                savedClimbJson: JSON.stringify(nextSavedClimb),
                savedPayloadSignature: signatureAtSave,
              },
              { retryOnFlush: serverAcknowledgedEdit && payloadChangedDuringSave },
            );
          } else {
            await discardAutosaveSlot();
          }
        } catch (error) {
          if (!serverAcknowledgedEdit) {
            throw error;
          }
          // The account copy is already committed. Keep its receipt while the
          // editor still has local work to finish.
          localDraftUpdateFailed = true;
        }
        if (updatedSavedRow && !isAuthCredentialGenerationCurrent(authGeneration)) {
          return false;
        }
        if (!localDraftUpdateFailed) {
          pendingUpdateRef.current = null;
        }
        setPendingNewClimb(false);
        setFailedSignature(null);
        setSavedSignature(signatureAtSave);
        setSavedSignatureUnknown(false);
        // Refresh the drafts list AND the Climbs tab's infinite list so the
        // just-saved climb appears / updates (mirrors useDeleteDraftClimb's key
        // set in lib/graphql/hooks/index.ts — create, edit, and publish-draft all
        // fall through to this same success path).
        void queryClient.invalidateQueries({ queryKey: ['searchClimbs'] });
        void queryClient.invalidateQueries({ queryKey: ['infiniteSearchClimbs'] });
        void queryClient.invalidateQueries({ queryKey: ['searchClimbsCount'] });
        // The You tab has its own authored-climbs feed, separate from board
        // search. Refresh it after creating, editing, or publishing a draft so a
        // recently viewed empty list cannot hide the climb for five minutes.
        // The drafts list and counts in My climbs (and the created-climbs list).
        invalidateMyDraftQueries(queryClient, { background: silent });
        void Promise.resolve(queryClient.invalidateQueries({ queryKey: ['userClimbs'] })).catch(() => {});
        if (silent) {
          return true;
        }
        // An admin's live heatmap counts the new climb at once; a downloaded board
        // catches up when the climb syncs down and the index rebuilds.
        void queryClient.invalidateQueries({ queryKey: ['holdHeatmap'] });
        setJustSaved(true);
        if (justSavedTimerRef.current) {
          clearTimeout(justSavedTimerRef.current);
        }
        justSavedTimerRef.current = setTimeout(() => setJustSaved(false), JUST_SAVED_MS);
        if (localDraftUpdateFailed) {
          showToast(t('createClimbForm.alerts.localDraftUpdateFailed'), 'warning');
          // A failed local checkpoint leaves newer edits on screen so the setter
          // can keep working; with nothing newer, a publish still closes.
          if (!nextSavedClimb.isDraft && payloadSignatureRef.current === liveSignatureAtSave) {
            onPublished?.();
          }
        } else if (!nextSavedClimb.isDraft) {
          showToast(
            nextSavedClimb.delivery === 'queued'
              ? t('mobile.create.autosave.waitingToSync')
              : t('mobile.create.save.publishedToast'),
            'success',
          );
          // A publish is commit-and-done: the editor closes so the toast shows
          // over the list behind it.
          onPublished?.();
        } else if (target === 'draft') {
          // The Save sheet's Draft row is done too. The screen closes the editor
          // and says where the draft went.
          onSavedDraft?.(nextSavedClimb);
        } else {
          showToast(
            nextSavedClimb.delivery === 'queued'
              ? t('mobile.create.autosave.waitingToSync')
              : t('mobile.create.save.draftToast'),
            'success',
          );
        }
        return true;
      } catch (err) {
        if (canUpdateSaved && currentSaved && !isAuthCredentialGenerationCurrent(authGeneration)) {
          return false;
        }
        // Web emits only `{ boardLayout }` for this event (create-climb-form.tsx);
        // match that (resolved layout NAME), plus a mobile-only `error_reason` that
        // doesn't affect any grouping web relies on.
        track(SHARED_EVENTS.ClimbCreateFailed, {
          boardLayout,
          error_reason: isDuplicateClimbError(err) ? 'duplicate' : 'exception',
        });
        if (isDuplicateClimbError(err)) {
          // The inline DuplicateBanner already explains this one and offers the
          // match — the status line would just repeat it.
          if (!silent) {
            setPublishDuplicateError(readDuplicateExtensions(err));
          } else {
            setFailedSignature(liveSignatureAtSave);
          }
        } else {
          // Without a persistent line the editor would go on reading "Saved on
          // this phone" — true, and silent about the account copy never
          // happening. Sticky until the next successful save or an edit, which
          // also stops the background autosave retrying the same payload.
          setFailedSignature(liveSignatureAtSave);
          if (silent) {
            return false;
          }
          // A refusal the server gave a code for is said in the climber's own
          // language: somebody else saved this climb while it was open here, the
          // viewer's access to the wall has changed since Edit was offered, or the
          // 24 hours are up. The server's prose is never shown. Nothing is retried
          // for them and nothing is thrown away: the working copy stays on screen
          // and in the autosave slot, and Save can be tapped again (after a
          // conflict the server re-reads the climb, so a second Save can succeed).
          const refusal = climbEditRefusal(err);
          // The wall was archived since this device last read it: say so, and re-read the wall so the editor's entry
          // points and the board sheet catch up.
          const wallRefusal = board.boardName === SPRAY_BOARD_NAME ? sprayWallLifecycleRefusal(err) : null;
          if (sprayWallRefusalMeansStaleWall(wallRefusal)) {
            refreshSprayWall(board.layoutId);
          }
          const refusalMessage = () => {
            if (refusal) {
              return climbEditRefusalMessage(refusal, t);
            }
            return wallRefusal
              ? sprayWallLifecycleMessage(wallRefusal, tBoards)
              : t('createClimbForm.alerts.saveFailedFallback');
          };
          showToast(refusalMessage(), 'error');
        }
        return false;
      } finally {
        saveInFlightRef.current = false;
        if (!silent) {
          setIsSaving(false);
        }
      }
    },
    [
      isAuthenticated,
      pendingClimbUuid,
      router,
      canSave,
      canPublish,
      name,
      litUpHoldsMap,
      generateFramesString,
      frameCount,
      publishedFramesPace,
      updateClimb,
      saveClimb,
      board,
      description,
      noMatch,
      usesNoMatchDescription,
      noKickboard,
      campus,
      anyFeet,
      isDraft,
      discardAutosaveSlot,
      persistAutosaveSlot,
      requestFocusName,
      formatAutoDraftName,
      syncSavedToQueue,
      showToast,
      t,
      tBoards,
      queryClient,
      onPublished,
      onSavedDraft,
      playbackPause,
    ],
  );

  // ---- Background autosave to the account. ----
  // Every climb with a hold is a draft in the account as soon as it can be: a
  // few seconds after the last change, signed in and online, the working copy is
  // written as a draft. Offline (or signed out) the phone slot keeps it, and the
  // next change once back online uploads it. A published climb is never touched
  // here: changing one is the climber's own Save.
  const serverAutosaveDirty = savedClimb == null ? canSave : hasUnsavedEdits;
  const isOnline = useSyncExternalStore(subscribeToOnline, readOnline, readOnline);
  const serverAutosaveArmed = shouldAutosaveToServer({
    authenticated: isAuthenticated,
    online: isOnline,
    visibility: visibilityOfSnapshot(savedClimb),
    hasHolds: canSave,
    blocked:
      board.boardName === 'quantum' ||
      editLocked ||
      hasMissingHolds ||
      pendingNewClimb ||
      publishDuplicateError != null ||
      failedSignature === payloadSignature ||
      savedClimb?.delivery === 'queued',
    dirty: serverAutosaveDirty,
    saveInFlight: isSaving,
  });
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  /**
   * Run one background save now. When another autosave is still on the wire,
   * this one queues behind it rather than being dropped, so edits made during
   * that round trip are sent as soon as it returns (it reads the newest state
   * through `handleSaveRef` when its turn comes). The climber's own Save in
   * flight needs no queueing: it disarms the timer and re-arms it when it settles.
   */
  // Bumped when a background save settles, so a Put on board waiting on it runs.
  const [autosaveSettled, setAutosaveSettled] = useState(0);
  const runServerAutosave = useCallback(() => {
    const previous = autosaveInFlightRef.current;
    if (saveInFlightRef.current && !previous) {
      return;
    }
    const run: Promise<boolean> = previous
      ? previous.catch(() => false).then(() => handleSaveRef.current('draft', { silent: true }))
      : handleSaveRef.current('draft', { silent: true });
    autosaveInFlightRef.current = run;
    void run
      .catch(() => false)
      .finally(() => {
        if (autosaveInFlightRef.current === run) {
          autosaveInFlightRef.current = null;
        }
        setAutosaveSettled((count) => count + 1);
      });
  }, []);
  useEffect(() => {
    if (!serverAutosaveArmed || !restoredRef.current) {
      return undefined;
    }
    const timer = setTimeout(() => runServerAutosave(), SERVER_AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [serverAutosaveArmed, payloadSignature, restoreEpoch, runServerAutosave]);

  // ---- Put on board (the wall button under the brushes). ----
  // A tap puts the climb on the climber's wall: the queue's current climb, lit
  // on a linked board. It also makes sure the draft is saved. A climb the
  // account has never seen is saved FIRST, so the queue, the wall and any tick
  // logged on it carry the real climb rather than a stand-in uuid the account
  // never gets (and so a spray wall, which needs a saved climb, can go up at
  // all). A climb already saved keeps its uuid, so it goes up at once and the
  // newer edits upload behind it.
  const setActiveOnWall = wallControl.setActive;
  const wallConnected = wallControl.connected;
  const putOnWall = useCallback(
    ({ quiet = false }: { quiet?: boolean } = {}) => {
      if (!serverAutosaveArmed) {
        setActiveOnWall({ quiet });
        return;
      }
      runServerAutosave();
      if (savedClimbRef.current) {
        setActiveOnWall({ quiet });
        return;
      }
      setPutOnWallQueued({ quiet, requiresLink: wallConnected });
    },
    [serverAutosaveArmed, runServerAutosave, setActiveOnWall, wallConnected],
  );
  useEffect(() => {
    if (!putOnWallQueued) {
      return;
    }
    // The link it was going to light dropped during the save: putting the
    // climb up now would leave it current with nothing lit.
    if (putOnWallQueued.requiresLink && !wallConnected) {
      setPutOnWallQueued(null);
      return;
    }
    // Waits for the save to settle, saved or not: a failed save still puts the
    // climb up where it can (`ensureCanSetActive` says why a spray wall can't).
    if (saveInFlightRef.current || autosaveInFlightRef.current) {
      return;
    }
    setPutOnWallQueued(null);
    setActiveOnWall({ quiet: putOnWallQueued.quiet });
  }, [putOnWallQueued, autosaveSettled, isSaving, savedClimb, setActiveOnWall, wallConnected]);
  const connectWall = wallControl.onPress;
  // A connect from Put on board puts the climb up too, but only once THIS
  // phone holds the link. Putting it up at the tap would also set a crewmate's
  // current climb while their phone still holds the board, and a connect that
  // fails would leave the climb up with nothing lit.
  const connectSeenPendingRef = useRef(false);
  const wallConnectPending = wallControl.pending;
  // Read through a ref: `putOnWall` changes with every paint (the autosave
  // arms), which would otherwise restart the connect-start timer below.
  const putOnWallRef = useRef(putOnWall);
  putOnWallRef.current = putOnWall;
  useEffect(() => {
    if (!putAfterConnect) {
      return undefined;
    }
    if (wallConnected) {
      setPutAfterConnect(false);
      putOnWallRef.current({ quiet: true });
      return undefined;
    }
    if (wallConnectPending) {
      connectSeenPendingRef.current = true;
      return undefined;
    }
    // The connect ended without a link: failed, cancelled, or a busy board.
    if (connectSeenPendingRef.current) {
      setPutAfterConnect(false);
      return undefined;
    }
    // A connect that never got going: give up, so a later link made somewhere
    // else doesn't put this climb up out of nowhere.
    const timer = setTimeout(() => setPutAfterConnect(false), PUT_AFTER_CONNECT_START_MS);
    return () => clearTimeout(timer);
  }, [putAfterConnect, wallConnected, wallConnectPending]);
  /** The wall button's tap, by what the model says it does (`resolveCreateWallTap`). */
  const handleWallTap = useCallback(
    (action: WallControlAction) => {
      setPutAfterConnect(false);
      switch (resolveCreateWallTap(action)) {
        case 'connect':
          // The connect lights the climb; putting it up once it links makes
          // one tap do what Put on board says. Quietly: a connect needs no
          // "save first" toast.
          if (connectWall() && canSave) {
            connectSeenPendingRef.current = false;
            setPutAfterConnect(true);
          }
          return;
        case 'put_on_wall':
          // A layered controller's tap sets it active and opens its own controls.
          if (wallControl.explicitSlots) {
            connectWall();
          }
          // Already waiting on the first save: that put goes up when it lands.
          else if (putOnWallQueued === null) {
            putOnWall();
          }
          return;
        case 'toggle':
          connectWall();
          return;
        case null:
          return;
      }
    },
    [connectWall, canSave, putOnWall, putOnWallQueued, wallControl.explicitSlots],
  );

  const dismissDuplicateError = useCallback(() => setPublishDuplicateError(null), []);

  // Hiding the control is the visible half; this is the other one. A stale render
  // of the action bar, a restored draft that somehow carries two frames, or a
  // future caller reaching the controller directly must not be able to give a
  // single-frame board a second frame — the frames string would then carry a
  // comma, which `getWoodsBluetoothPacket` rejects outright.
  const supportsMultiFrame = boardCapabilities.multiFrameClimbs;
  const guardedDuplicateFrame = useCallback(() => {
    if (!supportsMultiFrame) {
      return;
    }
    handleDuplicateFrame();
  }, [supportsMultiFrame, handleDuplicateFrame]);

  // ---- Route mode, entered and left from the header's overflow menu. ----
  // Entering changes no data: the transport simply appears, sitting on frame 1
  // with an add-frame chip. Deliberately NOT auto-creating frame 2 — a mode
  // switch that silently mutates the climb is a surprise, and the tool it
  // reveals is one tap away.
  const enterRouteMode = useCallback(() => {
    if (!supportsMultiFrame) {
      return;
    }
    setRouteMode(true);
  }, [supportsMultiFrame]);

  // Leaving is only offered while the climb is still one frame. Above that there
  // is no honest answer: frames are absolute snapshots, so "keep frame 1" throws
  // away every hold painted after the start position, and flattening silently
  // rewrites the climb. Deleting frames down to one is the explicit, undoable
  // path, so the menu row stays visible and disabled rather than doing either.
  const canLeaveRouteMode = frameCount === 1;
  const leaveRouteMode = useCallback(() => {
    if (frameCount > 1) {
      return;
    }
    setRouteMode(false);
  }, [frameCount]);

  // A route that lost its frames is a boulder again in every other reader's eyes
  // (search filters key off `frames_count`), but the setter is still in route
  // mode and may be about to re-add one. Only the flag's own control clears it.
  const showRouteTransport = supportsMultiFrame && (routeMode || frameCount > 1);

  const setFramesPace = useCallback((paceMs: number) => {
    setFramesPaceMs(clampAuthoredPaceMs(paceMs));
  }, []);

  // ---- Leaving the editor. ----
  // No confirm on any way out (the X, Android back): the phone slot already
  // keeps the work. The screen says where it went, once, after the editor has
  // gone (a toast fired under the editor would draw behind it).
  const closeStateRef = useRef({
    holdCount: 0,
    savedClimb,
    hasUnsavedEdits,
    localPersistenceAvailable,
    serverAutosaveArmed,
  });
  closeStateRef.current = {
    holdCount: Object.keys(litUpHoldsMap).length,
    savedClimb,
    hasUnsavedEdits,
    localPersistenceAvailable,
    serverAutosaveArmed,
  };
  /**
   * Settle the working copy for a close and say where it went. A draft whose
   * account copy is current gives up its phone slot, so the next New climb opens
   * blank (the draft is in My climbs and on the creator's My climbs shelf). Newer edits
   * still waiting for the background save are sent now, and the phone slot stays
   * as the fallback until the next open.
   */
  const prepareClose = useCallback((): CreateClimbCloseSummary => {
    const state = closeStateRef.current;
    const outcome = createClimbCloseOutcome({ holdCount: state.holdCount, saved: state.savedClimb });
    let notice: CreateClimbCloseSummary['notice'] = null;
    if (outcome === 'draft' && !state.hasUnsavedEdits) {
      void discardAutosaveSlot().catch(() => undefined);
      notice = 'drafts';
    } else if ((outcome === 'draft' || outcome === 'local_only') && state.serverAutosaveArmed) {
      // Signed in and online with a save still waiting on its timer, or a climb
      // not uploaded yet: send it now rather than leaving the account behind.
      // Queued behind an autosave already on the wire; the phone slot stays as
      // the fallback until the next open.
      runServerAutosave();
      notice = 'drafts';
    } else if (outcome === 'draft' || outcome === 'local_only') {
      // Offline, signed out, or the last upload failed: the newest copy is the phone's.
      notice = state.localPersistenceAvailable ? 'phone' : null;
    }
    return {
      outcome,
      holdCount: state.holdCount,
      climbUuid: state.savedClimb?.uuid ?? null,
      notice,
    };
  }, [discardAutosaveSlot, runServerAutosave]);

  const persistWorkingDraft = useCallback(async () => {
    if (saveInFlightRef.current || startNewInFlightRef.current) {
      throw new Error('Climb save or reset is already in progress');
    }
    if (!restoredRef.current || !isDraftStorageAvailable()) {
      throw new Error('Climb draft storage is not ready');
    }
    playbackPause();
    let snapshot: CreateClimbDraft;
    do {
      snapshot = autosaveDraftRef.current;
      await persistAutosaveSlot(snapshot);
      if (saveInFlightRef.current || startNewInFlightRef.current) {
        throw new Error('Climb save or reset started while preserving the draft');
      }
    } while (snapshot !== autosaveDraftRef.current);
  }, [persistAutosaveSlot, playbackPause]);

  const visibility = visibilityOfSnapshot(savedClimb);
  const saveSheet = useMemo(
    () => deriveSaveSheet({ saved: savedClimb, sprayWall: board.boardName === SPRAY_BOARD_NAME }),
    [savedClimb, board.boardName],
  );

  return {
    // editor state
    litUpHoldsMap,
    currentFramesString,
    startingCount,
    finishCount,
    isValid,
    canSave,
    canPublish,
    selectedBrush,
    setSelectedBrush,
    handlePaint,
    handleAssignRole,
    handleClearHolds,
    /** The wall's current hold ids; undefined off spray. */
    availableHoldIds,
    missingHoldIds,
    missingHoldCount,
    removeMissingHolds,
    /**
     * The remixed parent's frames, still naming any hold it lost, for the grey
     * rings (`useLostHoldGhosts`). Null for a new climb and for an edit in place.
     */
    remixSourceFrames: isEditing ? null : (forkFrames ?? null),
    handleNewClimb,
    pendingNewClimb,
    confirmNewClimb,
    blankClimbEpoch,
    cancelNewClimb,
    // frames (route/circuit editing)
    frameCount,
    currentFrameIndex,
    duplicateFrame: guardedDuplicateFrame,
    deleteFrame: handleDeleteFrame,
    frameDeletions,
    // route playback (transport)
    playback: playbackControls,
    handedOff,
    // route mode (the header's overflow menu owns entering and leaving)
    routeMode,
    showRouteTransport,
    enterRouteMode,
    leaveRouteMode,
    canLeaveRouteMode,
    /** Authored per-frame pace in ms — published as the climb's `frames_pace`. */
    framesPaceMs,
    setFramesPace,
    // undo/redo (current editing session only)
    undo: handleUndo,
    redo: handleRedo,
    canUndo,
    canRedo,
    // form fields
    name,
    setName,
    description,
    setDescription,
    isDraft,
    setIsDraft,
    noMatch,
    setNoMatch,
    noKickboard,
    setNoKickboard,
    campus,
    setCampus,
    anyFeet,
    setAnyFeet,
    /** False while the tracked climb's MoonBoard method already says "no feet",
     *  which the editor cannot change — the form hides the row rather than
     *  offering a toggle that would contradict the row it is editing. */
    anyFeetAvailable,
    /** Whether this board's climbs can hold more than one frame. Off on Woods,
     *  whose BLE packet builder rejects the comma a second frame introduces. */
    supportsMultiFrame,
    /** True when the climb being edited doesn't belong on this board size — the
     *  screen shows the unavailable state instead of an editor seeded with the
     *  wrong holds. */
    editSizeMismatch,
    // save
    saveState,
    handleSave,
    publishBlocked,
    /** Set Active with no save first: the climb as the editor holds it. */
    handleSetActive: wallControl.setActive,
    /** The wall button: a model input (`resolveCreateWallControl`) and its tap. */
    putOnWallPending: putOnWallQueued !== null,
    handleWallTap,
    publishDuplicateError,
    dismissDuplicateError,
    focusNameSignal,
    /** True after a Save tap with no name, until the name changes. */
    nameMissingHint,
    /** Bumped on every blank Save tap; the hint re-announces on a change. */
    nameMissingTick,
    /** What the account holds: draft, feedback (not offered yet) or published. */
    visibility,
    /** The Save sheet's rows for this climb. */
    saveSheet,
    /** The saved row, once there is one. */
    savedClimb,
    // persistence
    draftStatus,
    persistWorkingDraft,
    prepareClose,
    // wall control
    wallControl,
    // auth (re-export so the screen can render a login affordance if needed)
    isAuthenticated,
    refreshAuthState: auth.refreshAuthState,
  };
}
