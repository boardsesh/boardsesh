import type { PrivacyResourceAudience, PrivacyLocationAudience } from '@boardsesh/graphql/operations/privacy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BoardName, CreateBoardInput, UpdateBoardInput } from '@boardsesh/shared-schema';
import {
  SUPPORTED_BOARDS,
  ANGLES,
  normaliseSetIds,
  getBoardLayouts,
  getBoardSizesForLayoutId,
  getBoardSetsForLayoutAndSize,
  selectSetupLayout,
  selectSetupSize,
  toggleSetupSet,
  getBoardCapabilities,
  normalizeBoardCatalogAngles,
} from '@boardsesh/board-config';
import { defaultAngle } from '../../lib/boards/default-angle';
import type { BoardConfigPreset } from '../../lib/boards/board-config-preset';
import { cleanLayoutName } from './board-builder-labels';

/**
 * A board to pre-fill the builder with. The config fields (board/layout/size/
 * sets) drive the cascade and, when their VALUES change, re-seed it (see
 * `seedKey`). The optional meta fields pre-fill the "More options" form when
 * EDITING an existing board; they're seeded once via the `useState` initializers
 * (never re-seeded), so a render can't wipe the user's edits. The create flow
 * and the Popular-config seed omit them and fall back to the home-board defaults.
 */
export type BoardBuilderSeed = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  /** Comma-separated set ids. */
  setIds: string;
  angle?: number;
  // Meta (edit only):
  name?: string;
  isOwned?: boolean;
  isPublic?: boolean;
  isUnlisted?: boolean;
  hideLocation?: boolean;
  isAngleAdjustable?: boolean;
  hasLeds?: boolean;
  litByWallDevice?: boolean;
  locationName?: string;
  latitude?: number | null;
  longitude?: number | null;
  serialNumber?: string;
  /** Advertised BLE name of the Rogue workout timer paired to this board. */
  timerName?: string;
  /** The gym this board is already linked to (edit only). */
  gymUuid?: string | null;
  gymName?: string | null;
};

function parseSetIds(setIds: string): number[] {
  return setIds.split(',').map(Number).filter(Number.isFinite);
}

export type BoardBuilderOptions = {
  /** Submit the audience shown by the server-enabled privacy controls. */
  privacyEnabled?: boolean;
  /**
   * The setup to preselect for a board type, when the builder should open with
   * one chosen instead of waiting for a layout tap (#5654, "My own board"). It
   * seeds the first board type when there is no `seed`, and every board type
   * the climber switches to afterwards.
   *
   * A new identity is how late data reaches the builder: while nothing is
   * preselected for the current type and the climber has not tapped a layout,
   * size or set, it is asked again, so a popular list that lands after the
   * first frame still preselects the setup. Once a preset is on screen or the
   * climber has picked something, a new identity changes nothing.
   */
  preset?: (boardName: BoardName) => BoardConfigPreset | null;
  /**
   * The board type to open on when there is no `seed`, instead of the first
   * supported board. The picker's In range slot passes the type it heard, so a
   * climber at a MoonBoard lands on MoonBoard chips (and its preset), not
   * Kilter's.
   */
  initialBoardName?: BoardName;
  /**
   * The serial to open with when there is no `seed`: the one unsaved box of
   * `initialBoardName` the picker's In range slot heard (`builderSerialForRow`).
   * The builder's serial checks run on it like a typed one. It is said out
   * loud (`heardSerial`) while it stands, and goes when the board type moves
   * off the one it was heard as.
   */
  initialSerialNumber?: string;
};

function sameSetup(preset: BoardConfigPreset, layoutId: number | null, sizeId: number | null, setIds: number[]) {
  if (preset.layoutId !== layoutId || preset.sizeId !== sizeId) {
    return false;
  }
  return normaliseSetIds(preset.setIds.join(',')) === normaliseSetIds(setIds.join(','));
}

function sameAngles(first: readonly number[], second: readonly number[]): boolean {
  return first.length === second.length && first.every((angle, index) => angle === second[index]);
}

/**
 * The cascading board-config state machine behind the create-board builder
 * (board → layout → size → sets → angle), plus the optional "more options" meta
 * (name, ownership, visibility, location, serial). Pure of any rendering, so it
 * can drive a full screen and be unit-tested directly. Picking a size
 * auto-selects all of that size's sets, which is why the per-set toggles can
 * stay hidden behind Advanced for the 99% case.
 */
export function useBoardBuilder(seed?: BoardBuilderSeed | null, options?: BoardBuilderOptions) {
  const initialBoard = seed?.boardName ?? options?.initialBoardName ?? SUPPORTED_BOARDS[0];
  // A seed is the climber's own choice (a Popular card, the board being
  // edited), so it always wins over a preset.
  const [initialPreset] = useState(() => (seed ? null : (options?.preset?.(initialBoard) ?? null)));
  const presetRef = useRef(options?.preset);
  presetRef.current = options?.preset;
  // The preset on screen for the current board type, or null when that type
  // opened with nothing chosen. Compared against the selection to say whether
  // a board was saved exactly as preset (`presetKept`).
  const [appliedPreset, setAppliedPreset] = useState<BoardConfigPreset | null>(initialPreset);
  // True once the climber taps a layout, size or set chip. A board-type tap
  // clears it, because that resets everything below it. While false, late
  // preset data may still fill an empty cascade.
  const setupTouchedRef = useRef(false);
  const [boardName, setBoardName] = useState<BoardName>(initialBoard);
  const [layoutId, setLayoutId] = useState<number | null>(seed?.layoutId ?? initialPreset?.layoutId ?? null);
  const [sizeId, setSizeId] = useState<number | null>(seed?.sizeId ?? initialPreset?.sizeId ?? null);
  const [setIds, setSetIds] = useState<number[]>(seed ? parseSetIds(seed.setIds) : (initialPreset?.setIds ?? []));
  const [angle, setAngle] = useState<number>(seed?.angle ?? defaultAngle(initialBoard));
  // Downloaded angles come from the catalogue query after a model is
  // selected. Keeping that result in the builder lets create and edit share the
  // same validation boundary without putting network I/O in this pure hook.
  const [catalogAngles, setCatalogAngles] = useState<number[]>([]);
  // Meta seeds (edit) run once here — NOT in the re-seed effect — so re-renders
  // can't clobber edits. Create / Popular omit them, so the home-board defaults apply.
  const [name, setName] = useState(seed?.name ?? '');

  // New home boards start public with their exact location hidden: climbers
  // can find the wall, and the address stays private until the owner shares it.
  const [isOwned, setIsOwned] = useState(seed?.isOwned ?? true);
  const [isPublic, setIsPublic] = useState(seed?.isPublic ?? true);
  const [isUnlisted, setIsUnlisted] = useState(seed?.isUnlisted ?? false);
  const [hideLocation, setHideLocation] = useState(seed?.hideLocation ?? true);
  const [selectedPrivacyAudience, setPrivacyAudience] = useState<PrivacyResourceAudience | undefined>();
  const privacyAudience = selectedPrivacyAudience ?? (options?.privacyEnabled ? 'public' : undefined);
  const [privacyLocationAudience, setPrivacyLocationAudience] = useState<PrivacyLocationAudience | undefined>();
  // Most home boards with a kicker tilt are adjustable; default on.
  const [isAngleAdjustable, setIsAngleAdjustable] = useState(seed?.isAngleAdjustable ?? true);
  // Nearly every Kilter/Tension wall ships with a light kit; default on so the
  // common case needs no thought. Turning it off is what unlocks the no-LED
  // "active climb" flow (#4585).
  const [hasLeds, setHasLeds] = useState(seed?.hasLeds ?? true);
  // An internet-connected wall device (a laser projector, an LED controller)
  // lights the wall from the board feed, so climbers take the wall with no
  // Bluetooth. Off by default: nearly every wall is driven over Bluetooth.
  const [litByWallDevice, setLitByWallDevice] = useState(seed?.litByWallDevice ?? false);
  // The form shows the switch under LED lights on a catalogue board, and on its
  // own on a spray wall. While it is hidden the input leaves the field out, so a
  // value set elsewhere (the API, the web) is never reset by a save from here.
  const litByWallDeviceShown = boardName === 'spray' || hasLeds;
  const savedLitByWallDevice = litByWallDeviceShown ? litByWallDevice : undefined;
  const [locationName, setLocationName] = useState(seed?.locationName ?? '');
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(
    seed?.latitude != null && seed?.longitude != null ? { latitude: seed.latitude, longitude: seed.longitude } : null,
  );
  // The serial the In range slot heard, and the board type it was heard as.
  const [heardSerialOffer] = useState(() =>
    !seed && options?.initialSerialNumber ? { serial: options.initialSerialNumber, boardName: initialBoard } : null,
  );
  const heardSerialOfferRef = useRef(heardSerialOffer);
  const [serialNumber, setSerialNumber] = useState(seed?.serialNumber ?? heardSerialOffer?.serial ?? '');
  // Shown above the fold while the field still holds it untouched.
  const heardSerial = heardSerialOffer !== null && serialNumber === heardSerialOffer.serial ? serialNumber : null;
  const [timerName, setTimerName] = useState(seed?.timerName ?? '');
  // The gym this board sits in. Picking one is what gets the board onto the map
  // under a gym rather than as a lone pin (#4166).
  const [selectedGym, setSelectedGymState] = useState<{ uuid: string; name: string } | null>(
    seed?.gymUuid && seed?.gymName ? { uuid: seed.gymUuid, name: seed.gymName } : null,
  );

  // Re-seed when the seed's VALUES change (opened from a different Popular
  // config). Keyed on the serialized seed, not its object identity, so an
  // unmemoised seed prop can't cause an infinite re-seed→render loop. Read
  // through a ref so the effect deps stay just the key.
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const seedKey = seed ? `${seed.boardName}:${seed.layoutId}:${seed.sizeId}:${seed.setIds}:${seed.angle ?? ''}` : '';
  useEffect(() => {
    const current = seedRef.current;
    if (!current) {
      return;
    }
    setBoardName(current.boardName);
    setLayoutId(current.layoutId);
    setSizeId(current.sizeId);
    setSetIds(parseSetIds(current.setIds));
    setAngle(current.angle ?? defaultAngle(current.boardName));
    setCatalogAngles([]);
  }, [seedKey]);

  // Late preset data (#5654). The popular list the preset reads is usually
  // cached from the picker, but not always, and a first frame without it opens
  // on an empty cascade. When it lands, fill that cascade, but only while it is
  // still empty and untouched: never move a setup the climber is looking at or
  // has picked. The board type and the applied preset are read through refs so
  // the only trigger is the preset (the popular list) changing: a type switch
  // already applies that type's preset in `selectBoard`, so the effect has
  // nothing to add when the type changes.
  const boardNameRef = useRef(boardName);
  boardNameRef.current = boardName;
  // The current layout and size, for the selects below to tell a re-pick of
  // the ticked value (a no-op) from a change, without new callback identities.
  const layoutIdRef = useRef(layoutId);
  layoutIdRef.current = layoutId;
  const sizeIdRef = useRef(sizeId);
  sizeIdRef.current = sizeId;
  const appliedPresetRef = useRef(appliedPreset);
  appliedPresetRef.current = appliedPreset;
  const presetOption = options?.preset;
  useEffect(() => {
    if (seedRef.current || setupTouchedRef.current || appliedPresetRef.current) {
      return;
    }
    const latePreset = presetOption?.(boardNameRef.current) ?? null;
    if (!latePreset) {
      return;
    }
    setLayoutId(latePreset.layoutId);
    setSizeId(latePreset.sizeId);
    setSetIds(latePreset.setIds);
    setAppliedPreset(latePreset);
  }, [presetOption]);

  const layouts = useMemo(() => getBoardLayouts(boardName), [boardName]);
  const sizes = useMemo(
    () => (layoutId != null ? getBoardSizesForLayoutId(boardName, layoutId) : []),
    [boardName, layoutId],
  );
  const sets = useMemo(
    () => (layoutId != null && sizeId != null ? getBoardSetsForLayoutAndSize(boardName, layoutId, sizeId) : []),
    [boardName, layoutId, sizeId],
  );
  const requiresCatalogAngles = getBoardCapabilities(boardName).angleOptionsSource === 'catalog';
  const angles = requiresCatalogAngles ? catalogAngles : (ANGLES[boardName] ?? []);
  const rawLayoutName = layouts.find((layout) => layout.id === layoutId)?.name ?? boardName;

  // Each level resets everything below it so the cascade stays consistent.
  // The reset rules are `@boardsesh/board-config`'s setup selection, the same
  // ones the "Set up wrong" report fields use, so the two never drift.
  // Stable across renders (deps are only the levels above) so memoised chip
  // rows don't re-render when an unrelated field — e.g. the dragged angle —
  // changes. With a preset, "resets" means "moves to that type's preset", so a
  // climber switching from Kilter to Tension still has a working Save.
  //
  // Picking the value already picked changes nothing: a menu or a chip row
  // hands back its ticked option too, and resetting the levels below on that
  // would throw away the setup under the climber's thumb.
  const selectBoard = useCallback((next: BoardName) => {
    if (next === boardNameRef.current) {
      return;
    }
    const preset = presetRef.current?.(next) ?? null;
    setupTouchedRef.current = false;
    setBoardName(next);
    setLayoutId(preset?.layoutId ?? null);
    setSizeId(preset?.sizeId ?? null);
    setSetIds(preset?.setIds ?? []);
    setAppliedPreset(preset);
    setAngle(defaultAngle(next));
    setCatalogAngles([]);
    // A heard serial belongs to the box's own board type: another type is
    // another box. One the climber typed over stays.
    const offer = heardSerialOfferRef.current;
    if (offer && next !== offer.boardName) {
      setSerialNumber((current) => (current === offer.serial ? '' : current));
    }
  }, []);
  const selectLayout = useCallback(
    (next: number) => {
      if (next === layoutIdRef.current) {
        return;
      }
      setupTouchedRef.current = true;
      // The layout's default size and every set of it come with it. The rule
      // replaces every level below the board type, so none is passed in.
      const selected = selectSetupLayout({ boardName, layoutId: null, sizeId: null, setIds: [] }, next);
      setLayoutId(selected.layoutId);
      setSizeId(selected.sizeId);
      setSetIds(selected.setIds);
      if (getBoardCapabilities(boardName).angleOptionsSource === 'catalog') {
        setCatalogAngles([]);
      }
    },
    [boardName],
  );
  const selectSize = useCallback(
    (next: number) => {
      // Pre-select every set for the size — the common case (a "Full Ride" owner
      // has them all), and why the set toggles live behind Advanced.
      if (next === sizeIdRef.current) {
        return;
      }
      setupTouchedRef.current = true;
      const selected = selectSetupSize({ boardName, layoutId, sizeId: null, setIds: [] }, next);
      setSizeId(selected.sizeId);
      setSetIds(selected.setIds);
      if (getBoardCapabilities(boardName).angleOptionsSource === 'catalog') {
        setCatalogAngles([]);
      }
    },
    [boardName, layoutId],
  );
  const toggleSet = useCallback(
    (id: number) => {
      setupTouchedRef.current = true;
      // A toggle reads only the sets, so the levels between are left out.
      setSetIds((prev) => toggleSetupSet({ boardName, layoutId: null, sizeId: null, setIds: prev }, id).setIds);
    },
    [boardName],
  );

  const setCatalogAngleOptions = useCallback((nextAngles: readonly number[]) => {
    const normalizedAngles = normalizeBoardCatalogAngles(nextAngles);
    setCatalogAngles((previousAngles) =>
      sameAngles(previousAngles, normalizedAngles) ? previousAngles : normalizedAngles,
    );
    // Preserve an edit seed or the user's selection when it is valid. Only seed
    // the first sorted catalogue value after the query has returned options.
    if (normalizedAngles.length > 0) {
      setAngle((previousAngle) => (normalizedAngles.includes(previousAngle) ? previousAngle : normalizedAngles[0]));
    }
  }, []);

  const hasRequiredCatalogAngle = !requiresCatalogAngles || angles.length > 0;
  const canCreate = layoutId != null && sizeId != null && setIds.length > 0 && hasRequiredCatalogAngle;
  // The selection is exactly the preset the builder chose for this board type:
  // a board saved like this was never changed below the board-type chips.
  const presetKept = appliedPreset != null && sameSetup(appliedPreset, layoutId, sizeId, setIds);

  /**
   * Pick (or clear) the board's gym. Stamping the gym's own coordinates onto the
   * board is what lets the server's proximity check pass for a gym the user
   * doesn't run, and it's the more accurate value anyway.
   *
   * The location name is back-filled from the gym only when it's blank or still
   * holds the name this function last put there. Guarding on "blank" alone made
   * the back-fill sticky: pick gym A, switch to gym B, and the board ends up
   * linked to B but labelled A. Anything the user typed themselves is left alone.
   */
  const autoFilledLocationRef = useRef<string | null>(null);
  const setSelectedGym = useCallback(
    (gym: { uuid: string; name: string; latitude?: number | null; longitude?: number | null } | null) => {
      setSelectedGymState(gym ? { uuid: gym.uuid, name: gym.name } : null);
      if (!gym) {
        return;
      }
      if (gym.latitude != null && gym.longitude != null) {
        setCoords({ latitude: gym.latitude, longitude: gym.longitude });
      } else {
        // A gym with no coordinates can't vouch for the previous gym's, and a
        // stale pair would aim the server's proximity check at the wrong place.
        setCoords(null);
      }
      setLocationName((previous) => {
        const isOurs = previous.trim().length === 0 || previous === autoFilledLocationRef.current;
        return isOurs ? gym.name : previous;
      });
      autoFilledLocationRef.current = gym.name;
    },
    [],
  );

  /**
   * The validated CreateBoardInput, or null when the config is incomplete.
   * `fallbackName` (e.g. an auto-generated "Marco's Kilter Original 12×12") is
   * used when the user left the name blank; defaults to the cleaned layout name.
   */
  const buildCreateInput = (fallbackName?: string): CreateBoardInput | null => {
    if (layoutId == null || sizeId == null || setIds.length === 0 || !hasRequiredCatalogAngle) {
      return null;
    }
    return {
      boardType: boardName,
      layoutId,
      sizeId,
      // Canonical order so a re-ticked set matches an existing owned board.
      setIds: normaliseSetIds(setIds.join(',')),
      name: name.trim() || fallbackName?.trim() || cleanLayoutName(rawLayoutName, boardName),
      angle,
      isOwned,
      ...(privacyAudience ? { audience: privacyAudience } : {}),
      ...(privacyLocationAudience ? { locationAudience: privacyLocationAudience } : {}),
      isPublic,
      isUnlisted,
      hideLocation,
      isAngleAdjustable,
      hasLeds,
      litByWallDevice: savedLitByWallDevice,
      serialNumber: serialNumber.trim() || undefined,
      timerName: timerName.trim() || undefined,
      locationName: locationName.trim() || undefined,
      latitude: coords?.latitude,
      longitude: coords?.longitude,
      gymUuid: selectedGym?.uuid,
    };
  };

  /**
   * The validated UpdateBoardInput for `boardUuid`, or null when the config is
   * incomplete. Name/angle/visibility/location/serial are always editable.
   *
   * The config (layout/size/sets) is sent only when it is both unlocked and
   * genuinely different from `currentConfig`. `lockedConfig` means the viewer may
   * not change it at all. The unchanged case matters just as much: the form is
   * seeded with the board's own config, so every save used to resend it, the
   * server saw "config fields present" and ran its duplicate-config guard against
   * a config that never moved — which is how renaming one of two same-config
   * boards ended up rejected for colliding with its sibling. Set ids are compared
   * normalised, since the stored order is whatever the board was created with.
   *
   * Emptied location/serial are sent as `null` so editing them to blank clears
   * the stored value (vs `buildCreateInput`, which has nothing to clear).
   */
  const buildUpdateInput = (
    boardUuid: string,
    options?: {
      lockedConfig?: boolean;
      fallbackName?: string;
      /** The board's stored config, so an unchanged config is left out of the input. */
      currentConfig?: { layoutId: number; sizeId: number; setIds: string };
    },
  ): UpdateBoardInput | null => {
    if (layoutId == null || sizeId == null || setIds.length === 0 || !hasRequiredCatalogAngle) {
      return null;
    }
    const input: UpdateBoardInput = {
      boardUuid,
      name: name.trim() || options?.fallbackName?.trim() || cleanLayoutName(rawLayoutName, boardName),
      angle,
      isOwned,
      isPublic,
      isUnlisted,
      hideLocation,
      isAngleAdjustable,
      hasLeds,
      litByWallDevice: savedLitByWallDevice,
      // null (not undefined) so emptying a previously-set field clears it on the
      // server — undefined would leave the old value in place (see UpdateBoardInput).
      serialNumber: serialNumber.trim() || null,
      timerName: timerName.trim() || null,
      locationName: locationName.trim() || null,
      latitude: coords?.latitude,
      longitude: coords?.longitude,
    };
    const nextSetIds = normaliseSetIds(setIds.join(','));
    const currentConfig = options?.currentConfig;
    const configUnchanged =
      currentConfig != null &&
      currentConfig.layoutId === layoutId &&
      currentConfig.sizeId === sizeId &&
      normaliseSetIds(currentConfig.setIds) === nextSetIds;
    if (!options?.lockedConfig && !configUnchanged) {
      input.layoutId = layoutId;
      input.sizeId = sizeId;
      input.setIds = nextSetIds;
    }
    return input;
  };

  return {
    // config
    boardName,
    layoutId,
    sizeId,
    setIds,
    angle,
    privacyAudience,
    setPrivacyAudience,
    privacyLocationAudience,
    setPrivacyLocationAudience,
    // meta
    name,
    isOwned,
    isPublic,
    isUnlisted,
    hideLocation,
    isAngleAdjustable,
    hasLeds,
    litByWallDevice,
    litByWallDeviceShown,
    locationName,
    coords,
    serialNumber,
    timerName,
    selectedGym,
    // derived
    heardSerial,
    layouts,
    sizes,
    sets,
    angles,
    rawLayoutName,
    canCreate,
    presetKept,
    // actions
    selectBoard,
    selectLayout,
    selectSize,
    toggleSet,
    setCatalogAngleOptions,
    setAngle,
    setName,
    setIsOwned,
    setIsPublic,
    setIsUnlisted,
    setHideLocation,
    setIsAngleAdjustable,
    setHasLeds,
    setLitByWallDevice,
    setLocationName,
    setCoords,
    setSerialNumber,
    setTimerName,
    setSelectedGym,
    buildCreateInput,
    buildUpdateInput,
  };
}
