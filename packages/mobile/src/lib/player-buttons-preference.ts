import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getSetting, hasSetting, resetSetting, setSetting, subscribeSettings, useSetting } from '../settings/hooks';
import { importSettingOnce } from '../settings/import-once';
import { readOlderButtons, toButtonsRecord, withBookmarkForHeart } from './heart-button-import';
import { getDefaultPlayerPreviousNext, useDefaultPlayerPreviousNext } from './player-navigation-default';
import {
  isSameSectionLayout,
  sanitiseSectionLayout,
  unknownSectionVisibility,
  withUnknownSectionsKept,
  type SectionLayoutRecord,
  type SectionLayoutSpec,
  type SectionMoveDirection,
} from './section-layout';
import { createSectionLayoutStore, useSectionLayout } from './section-layout-store';
import {
  DEFAULT_PLAYER_BOARD_CONTROL,
  DEFAULT_PLAYER_BUTTONS,
  DEFAULT_PLAYER_BUTTONS_POSITION,
  PLAYER_BUTTONS_LAYOUT,
  sanitisePlayerBoardControl,
  sanitisePlayerButtonsPosition,
  type PlayerBoardControl,
  type PlayerButtonId,
  type PlayerButtonsLayout,
  type PlayerButtonsPosition,
} from './player-buttons';

// The climber's player buttons, kept in the synchronous settings store (MMKV),
// so the bar is drawn right on its first frame: no jump from today's bar to
// theirs. Device-local, like the sections below the climb.
//
// Four keys: the buttons' order and switches (`playerButtonsV5`, `null` while
// they match the defaults, so a later release's defaults still reach a climber
// who never changed them), the Previous and next switch, the position, and the
// switch for the mirror's result on the Mirror button (`playerMirrorBadge`).
// `resetAllSettings` clears them. The newest older record (V4, V3, V2) is imported
// once before the first snapshot, with the bookmark where its heart was
// (`heart-button-import.ts`). The older records are kept for rollback.

// Frozen layouts prevent a new button from changing an existing custom bar.
type V4PlayerButtonId = PlayerButtonId | 'favorite';
type LegacyPlayerButtonId = Exclude<V4PlayerButtonId, 'playNext' | 'climbLater'>;
const V2_PLAYER_BUTTONS: SectionLayoutSpec<LegacyPlayerButtonId> = {
  ids: ['mirror', 'favorite', 'queue', 'share', 'angle'],
  defaults: {
    order: ['mirror', 'favorite', 'queue', 'share', 'angle'],
    visible: { mirror: true, favorite: true, queue: true, share: false, angle: false },
  },
};
const V3_PLAYER_BUTTONS: SectionLayoutSpec<LegacyPlayerButtonId> = {
  ids: ['mirror', 'angle', 'favorite', 'share', 'queue'],
  defaults: {
    order: ['mirror', 'angle', 'favorite', 'share', 'queue'],
    visible: { mirror: true, angle: true, favorite: true, share: true, queue: true },
  },
};
const V4_PLAYER_BUTTONS: SectionLayoutSpec<V4PlayerButtonId> = {
  ids: ['mirror', 'angle', 'playNext', 'climbLater', 'favorite', 'share', 'queue'],
  defaults: {
    order: ['mirror', 'angle', 'playNext', 'climbLater', 'favorite', 'share', 'queue'],
    visible: { mirror: true, angle: true, playNext: true, climbLater: false, favorite: true, share: true, queue: true },
  },
};

type PlayerButtonsRecord = (SectionLayoutRecord & { readonly boardControl?: string }) | null;

/** The newest older record there is, `null` ones included: that climber was on the defaults. */
function readOlderRecord(): {
  stored: unknown;
  spec: SectionLayoutSpec<V4PlayerButtonId> | SectionLayoutSpec<LegacyPlayerButtonId>;
} {
  if (hasSetting('playerButtonsV4')) {
    return { stored: getSetting('playerButtonsV4'), spec: V4_PLAYER_BUTTONS };
  }
  if (hasSetting('playerButtonsV3')) {
    return { stored: getSetting('playerButtonsV3'), spec: V3_PLAYER_BUTTONS };
  }
  return { stored: getSetting('playerButtonsV2'), spec: V2_PLAYER_BUTTONS };
}

function importOlderPlayerButtons(): PlayerButtonsRecord {
  const { stored, spec } = readOlderRecord();
  const boardControl = boardControlIn(stored);
  const older = readOlderButtons<string>(spec, stored);
  if (older === null) {
    return withBoardControl(null, boardControl);
  }
  const { order, visible } = withBookmarkForHeart(older);
  // A bar set up before Play next existed does not get it unasked.
  return withBoardControl(
    toButtonsRecord(PLAYER_BUTTONS_LAYOUT, { order, visible: { playNext: false, ...visible } }),
    boardControl,
  );
}

/** A record the section store would ignore (another version, not a record) reads as the default. */
function boardControlIn(record: unknown): PlayerBoardControl {
  if (typeof record !== 'object' || record === null || !('version' in record) || record.version !== 1) {
    return DEFAULT_PLAYER_BOARD_CONTROL;
  }
  return sanitisePlayerBoardControl('boardControl' in record ? record.boardControl : undefined);
}

const readPlayerButtonsRecord: () => unknown = importSettingOnce('playerButtonsV5', importOlderPlayerButtons);

/** The stored choice. */
function readBoardControl(): PlayerBoardControl {
  try {
    return boardControlIn(readPlayerButtonsRecord());
  } catch {
    return DEFAULT_PLAYER_BOARD_CONTROL;
  }
}

// The board control rides the buttons' record (#7000). The section store only
// knows order and switches, so its writes carry the choice across: a layout
// back on its defaults stays a record while the bulb is chosen.
export const playerButtonsStore = createSectionLayoutStore({
  spec: PLAYER_BUTTONS_LAYOUT,
  read: readPlayerButtonsRecord,
  write: (record) => setSetting('playerButtonsV5', withBoardControl(record, readBoardControl())),
});

function withBoardControl(
  record: SectionLayoutRecord | null,
  boardControl: PlayerBoardControl,
): (SectionLayoutRecord & { boardControl?: string }) | null {
  if (boardControl === DEFAULT_PLAYER_BOARD_CONTROL) {
    if (record === null) {
      return null;
    }
    const { order, visible } = record;
    return { version: 1, order, visible };
  }
  const base = record ?? {
    version: 1 as const,
    order: [...DEFAULT_PLAYER_BUTTONS.order],
    visible: { ...DEFAULT_PLAYER_BUTTONS.visible },
  };
  return { version: 1, order: base.order, visible: base.visible, boardControl };
}

/** Choose the wall button or the bulb, keeping the buttons' order and switches. */
export function setPlayerBoardControl(boardControl: PlayerBoardControl): void {
  if (readBoardControl() === boardControl) {
    return;
  }
  let stored: SectionLayoutRecord | null = null;
  try {
    const current = readPlayerButtonsRecord();
    if (typeof current === 'object' && current !== null && 'version' in current && current.version === 1) {
      const layout = current as { order?: unknown; visible?: unknown };
      const buttons = sanitiseSectionLayout(PLAYER_BUTTONS_LAYOUT, current);
      stored = {
        version: 1,
        order: withUnknownSectionsKept(PLAYER_BUTTONS_LAYOUT, buttons.order, layout.order),
        visible: { ...unknownSectionVisibility(PLAYER_BUTTONS_LAYOUT, layout.visible), ...buttons.visible },
      };
    }
  } catch {
    // An unreadable record reads as the defaults.
  }
  // Back on the wall button with the buttons on their defaults: `null` again,
  // so a later release's defaults still reach this climber.
  if (
    boardControl === DEFAULT_PLAYER_BOARD_CONTROL &&
    stored !== null &&
    isSameSectionLayout(sanitiseSectionLayout(PLAYER_BUTTONS_LAYOUT, stored), DEFAULT_PLAYER_BUTTONS) &&
    stored.order.length === DEFAULT_PLAYER_BUTTONS.order.length &&
    Object.keys(unknownSectionVisibility(PLAYER_BUTTONS_LAYOUT, stored.visible)).length === 0
  ) {
    stored = null;
  }
  setSetting('playerButtonsV5', withBoardControl(stored, boardControl));
}

function subscribeBoardControl(listener: () => void): () => void {
  return subscribeSettings(listener);
}

/** The wall button or the bulb. A primitive snapshot, so unrelated writes don't re-render. */
export function usePlayerBoardControl(): PlayerBoardControl {
  return useSyncExternalStore(subscribeBoardControl, readBoardControl, readBoardControl);
}

export type PlayerButtonsPreference = {
  buttons: PlayerButtonsLayout;
  previousNext: boolean;
  position: PlayerButtonsPosition;
  boardControl: PlayerBoardControl;
  /** Draw the mirror's best result at this angle on the Mirror button. */
  mirrorBadge: boolean;
};

export const DEFAULT_PLAYER_MIRROR_BADGE = true;

export function isDefaultPlayerButtons({
  buttons,
  previousNext,
  position,
  boardControl,
  mirrorBadge,
}: PlayerButtonsPreference): boolean {
  return (
    isSameSectionLayout(buttons, DEFAULT_PLAYER_BUTTONS) &&
    previousNext === getDefaultPlayerPreviousNext() &&
    position === DEFAULT_PLAYER_BUTTONS_POSITION &&
    boardControl === DEFAULT_PLAYER_BOARD_CONTROL &&
    mirrorBadge === DEFAULT_PLAYER_MIRROR_BADGE
  );
}

/** Restore today's bar below the board, with the wall button and this platform's navigation default. */
export function restorePlayerButtonDefaults(): void {
  setPlayerBoardControl(DEFAULT_PLAYER_BOARD_CONTROL);
  playerButtonsStore.restoreDefaults();
  // Written only when they differ, so a restore doesn't wake every settings reader twice.
  if (hasSetting('playerPreviousNext')) {
    resetSetting('playerPreviousNext');
  }
  if (getSetting('playerMirrorBadge') !== DEFAULT_PLAYER_MIRROR_BADGE) {
    resetSetting('playerMirrorBadge');
  }
  if (sanitisePlayerButtonsPosition(getSetting('playerButtonsPosition')) !== DEFAULT_PLAYER_BUTTONS_POSITION) {
    setSetting('playerButtonsPosition', DEFAULT_PLAYER_BUTTONS_POSITION);
  }
}

// Absence is a separate snapshot from false: restoring the default after a
// mouse is attached must notify React even when the launch default was false.
function readStoredPreviousNext(): boolean | undefined {
  if (!hasSetting('playerPreviousNext')) {
    return undefined;
  }
  const stored = getSetting('playerPreviousNext');
  return typeof stored === 'boolean' ? stored : undefined;
}
const serverPreviousNext = (): undefined => undefined;

/** The Mirror button's result switch alone, for a bar that needs nothing else from the preference. */
export function usePlayerMirrorBadge(): boolean {
  const [stored] = useSetting('playerMirrorBadge');
  return typeof stored === 'boolean' ? stored : DEFAULT_PLAYER_MIRROR_BADGE;
}

/** What the player draws from. Re-renders only when one of the five changes. */
export function usePlayerButtonsPreference(): PlayerButtonsPreference {
  const buttons = useSectionLayout(playerButtonsStore);
  const boardControl = usePlayerBoardControl();
  const storedPreviousNext = useSyncExternalStore(subscribeBoardControl, readStoredPreviousNext, serverPreviousNext);
  const [storedPosition] = useSetting('playerButtonsPosition');
  const automaticPreviousNext = useDefaultPlayerPreviousNext();
  const previousNext = storedPreviousNext ?? automaticPreviousNext;
  const position = sanitisePlayerButtonsPosition(storedPosition);
  const mirrorBadge = usePlayerMirrorBadge();
  return useMemo(
    () => ({ buttons, previousNext, position, boardControl, mirrorBadge }),
    [buttons, previousNext, position, boardControl, mirrorBadge],
  );
}

/** The preference plus every way to change it, for View options and Settings. */
export function usePlayerButtonsEditor() {
  const preference = usePlayerButtonsPreference();
  const [, writePreviousNext] = useSetting('playerPreviousNext');
  const [, writePosition] = useSetting('playerButtonsPosition');
  const [, writeMirrorBadge] = useSetting('playerMirrorBadge');
  const setVisible = useCallback(
    (buttonId: PlayerButtonId, visible: boolean) => playerButtonsStore.setVisible(buttonId, visible),
    [],
  );
  const move = useCallback(
    (buttonId: PlayerButtonId, direction: SectionMoveDirection) => playerButtonsStore.move(buttonId, direction),
    [],
  );
  return {
    ...preference,
    setVisible,
    move,
    setPreviousNext: writePreviousNext,
    setPosition: writePosition,
    setMirrorBadge: writeMirrorBadge,
    setBoardControl: setPlayerBoardControl,
    restoreDefaults: restorePlayerButtonDefaults,
  };
}
