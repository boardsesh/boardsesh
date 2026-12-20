import {
  BOARD_RENDER_PRESETS,
  applyBoardRenderPreset,
  matchingPresetId,
  mergePresetPreservingAccessibility,
  type BoardRenderPresetId,
} from '../board-render-presets';
import {
  BOARD_RENDER_SETTING_BOUNDS,
  DEFAULT_BOARDSESH_RENDER_SETTINGS,
  VEIL_SETTING_OPACITY,
  setBoardRenderModePreference,
  type BoardRenderDefault,
  type BoardRenderSettings,
} from '../board-render-settings';

/**
 * The board looks a climber picks between, as one list both surfaces render:
 * the one-time board-look step in onboarding, and the Board look settings
 * screen. Pure — no React, no storage — so the option order, the preview
 * bundles and the write path are all unit-testable without a renderer.
 *
 * "Classic" is an option here even though it is not a preset: `BOARD_RENDER_PRESETS`
 * only describes the Aura drawing's knobs, and the classic marker overlay
 * is a different drawing selected by `mode`. Folding both into one list is the
 * whole point — a climber choosing a look does not care which of the two
 * mechanisms expresses it.
 */

export type BoardLookOptionId = BoardRenderPresetId | 'classic' | 'custom';

export type BoardLookOption = {
  id: BoardLookOptionId;
  labelI18nKey: string;
  descriptionI18nKey: string;
  /**
   * The settings a preview card draws under, BEFORE the accessibility merge.
   *
   * `null` means "draw the climber's own live settings" — the configurable
   * Custom-card preview source. The settings screen passes the live variant, so
   * its Custom card mirrors what the climber has actually built; the onboarding
   * step has no custom settings to show yet, so it previews the Aura Bold
   * bundle under a question mark instead.
   */
  previewSettings: BoardRenderSettings | null;
  /** Draw the "?" plate over the preview (the onboarding Custom card). */
  placeholderOverlay: boolean;
  /**
   * The card is a lie unless the capability probe says `true` — an installed
   * library that predates the Aura drawing accepts its config, ignores
   * every field and hands back a classic render.
   */
  requiresBoardseshRenderer: boolean;
};

function presetValues(id: BoardRenderPresetId): BoardRenderSettings {
  const preset = BOARD_RENDER_PRESETS.find((entry) => entry.id === id);
  if (!preset) {
    throw new Error(`Unknown board render preset: ${id}`);
  }
  return preset.values;
}

/**
 * Frozen classic bundle for the Classic card's preview.
 *
 * The `boardsesh` knob bundle is inert: `buildBoardRenderSignature` returns `''` for a
 * classic render, so this card's cache key is byte-identical to the one every
 * classic surface in the app already uses and the two share a single PNG.
 */
export const CLASSIC_PREVIEW_SETTINGS: BoardRenderSettings = Object.freeze({
  mode: 'classic',
  boardsesh: DEFAULT_BOARDSESH_RENDER_SETTINGS,
});

const AURA_OPTION: BoardLookOption = {
  id: 'aura',
  labelI18nKey: 'mobile.settings.boardLook.presets.aura',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.aura',
  previewSettings: presetValues('aura'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

const AURA_SUBTLE_OPTION: BoardLookOption = {
  id: 'aura-subtle',
  labelI18nKey: 'mobile.settings.boardLook.presets.auraSubtle',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.auraSubtle',
  previewSettings: presetValues('aura-subtle'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

const AURA_OUTLINE_OPTION: BoardLookOption = {
  id: 'aura-outline',
  labelI18nKey: 'mobile.settings.boardLook.presets.auraOutline',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.auraOutline',
  previewSettings: presetValues('aura-outline'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

/**
 * The look a new spray wall starts on.
 *
 * Outline, because a spray wall's holds are traced from the climber's own
 * photo: a solid edge shows exactly which blob was lit, where a soft glow on
 * a busy home wall blurs into its neighbours. The spray-wall creation step
 * reads this as its default selection, so the id must stay a real option in
 * both rails (pinned by a test).
 */
export const DEFAULT_SPRAY_WALL_LOOK_OPTION_ID: BoardLookOptionId = AURA_OUTLINE_OPTION.id;

const MODERN_CLASSIC_OPTION: BoardLookOption = {
  id: 'modern-classic',
  labelI18nKey: 'mobile.settings.boardLook.presets.modernClassic',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.modernClassic',
  previewSettings: presetValues('modern-classic'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

const MAX_CONTRAST_OPTION: BoardLookOption = {
  id: 'max-contrast',
  labelI18nKey: 'mobile.settings.boardLook.presets.maxContrast',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.maxContrast',
  previewSettings: presetValues('max-contrast'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

const AURA_BOLD_OPTION: BoardLookOption = {
  id: 'aura-bold',
  labelI18nKey: 'mobile.settings.boardLook.presets.auraBold',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.auraBold',
  previewSettings: presetValues('aura-bold'),
  placeholderOverlay: false,
  requiresBoardseshRenderer: true,
};

const CLASSIC_OPTION: BoardLookOption = {
  id: 'classic',
  labelI18nKey: 'mobile.settings.boardLook.mode.options.classic',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.classic',
  previewSettings: CLASSIC_PREVIEW_SETTINGS,
  placeholderOverlay: false,
  requiresBoardseshRenderer: false,
};

/**
 * The onboarding step's Custom card: an Aura Bold render under a question mark.
 * There is nothing of the climber's own to show yet — the whole point of the
 * card is that they are about to go and build it.
 */
const CUSTOM_ONBOARDING_OPTION: BoardLookOption = {
  id: 'custom',
  labelI18nKey: 'mobile.settings.boardLook.presets.custom',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.custom',
  previewSettings: presetValues('aura-bold'),
  placeholderOverlay: true,
  requiresBoardseshRenderer: true,
};

/** The settings screen's Custom card: a mirror of what the climber has built. */
const CUSTOM_SETTINGS_OPTION: BoardLookOption = {
  id: 'custom',
  labelI18nKey: 'mobile.settings.boardLook.presets.custom',
  descriptionI18nKey: 'mobile.settings.boardLook.presets.descriptions.custom',
  previewSettings: null,
  placeholderOverlay: false,
  requiresBoardseshRenderer: false,
};

/**
 * Product order: strongest to plainest, with the two circle-drawing looks
 * adjacent.
 *
 * The rail reads as a dimmer switch rather than a menu — Aura, then its quieter
 * variant, then the stroke-forward looks: Aura Outline (a solid edge on the
 * traced hold), then the two looks that draw circles instead of traced holds
 * (Modern Classic keeps the veil, Classic drops it), then the strongest wash.
 * Outline sits with the defined-edge looks rather than the soft Aura variants
 * because that is what it reads as. Modern Classic sits immediately before
 * Classic on purpose: a climber who came here for the circles they already know
 * meets the veiled version of them first, and the pair can be compared with one
 * swipe. Custom is last.
 */
export const BOARD_LOOK_ONBOARDING_OPTIONS: readonly BoardLookOption[] = [
  AURA_OPTION,
  AURA_SUBTLE_OPTION,
  AURA_OUTLINE_OPTION,
  MODERN_CLASSIC_OPTION,
  CLASSIC_OPTION,
  MAX_CONTRAST_OPTION,
  CUSTOM_ONBOARDING_OPTION,
];

/**
 * The settings screen shows Aura Bold too — there is room, and no decision to rush.
 * Same ordering as the step, with Bold kept next to the other Aura variants so
 * the two surfaces read the same way.
 */
export const BOARD_LOOK_SETTINGS_OPTIONS: readonly BoardLookOption[] = [
  AURA_OPTION,
  AURA_SUBTLE_OPTION,
  AURA_BOLD_OPTION,
  AURA_OUTLINE_OPTION,
  MODERN_CLASSIC_OPTION,
  CLASSIC_OPTION,
  MAX_CONTRAST_OPTION,
  CUSTOM_SETTINGS_OPTION,
];

/**
 * The looks a spray wall's creator picks between in the add-a-wall flow.
 *
 * The onboarding rail without its Custom card: Custom means "go and build your
 * own in Board look", which is a climber's personal settings screen, not a look
 * that can be stored on a wall for everyone else.
 */
export const SPRAY_WALL_LOOK_OPTIONS: readonly BoardLookOption[] = BOARD_LOOK_ONBOARDING_OPTIONS.filter(
  (option) => option.id !== 'custom',
);

/**
 * The bundle a wall stores when its creator picks a card, or `null` for a card
 * that has none to store.
 *
 * The card's own frozen `previewSettings` — the preset's values verbatim, or the
 * classic bundle — and deliberately NOT merged with the creator's accessibility
 * fields the way `applyBoardLookOption` merges them for a climber's own
 * preference. A wall look is for every other climber on the wall; each of them
 * gets THEIR accessibility floor raised onto it when it is resolved
 * (`resolveEffectiveRenderSettings`), so baking the creator's in would only force
 * role glyphs on climbers who never asked for them.
 */
export function boardLookOptionWallDefault(
  id: BoardLookOptionId,
  options: readonly BoardLookOption[] = SPRAY_WALL_LOOK_OPTIONS,
): BoardRenderDefault | null {
  const settings = options.find((option) => option.id === id)?.previewSettings;
  if (!settings || settings.mode === 'default') {
    return null;
  }
  return { mode: settings.mode, boardsesh: settings.boardsesh };
}

/** The spray look step's dimming slider: 0 (off) to the veil's own ceiling. */
export const SPRAY_WALL_DIM_RANGE = BOARD_RENDER_SETTING_BOUNDS.veilOpacity;
export const SPRAY_WALL_DIM_STEP = 0.05;

/**
 * How hard a look dims the rest of a spray wall, 0–0.9, or `null` for a look
 * with nothing to dim (Classic draws no veil).
 *
 * `auto` reads 0: it sizes the veil from a measured wall brightness, and a
 * spray wall has none, so on a photo it draws nothing (`resolveVeilOpacity`).
 */
export function sprayWallDimLevel(option: BoardLookOption): number | null {
  const settings = option.previewSettings;
  if (!settings || settings.mode === 'classic') {
    return null;
  }
  const { veil, veilOpacity } = settings.boardsesh;
  switch (veil) {
    case 'soft':
      return VEIL_SETTING_OPACITY.soft;
    case 'strong':
      return VEIL_SETTING_OPACITY.strong;
    case 'custom':
      return veilOpacity;
    case 'off':
    case 'auto':
      return 0;
  }
}

/**
 * The spray look options with the creator's dimming applied to every look that
 * has a veil, or unchanged for `dim: null` (the slider not touched yet, so each
 * card keeps its own).
 *
 * Applied to the options themselves so the preview cards and the stored bundle
 * (`boardLookOptionWallDefault`) cannot disagree. 0 stores `veil: 'off'` rather
 * than a zero-strength custom veil, which reads the same and says what it means.
 * Callers memoize on `dim`: each option's `previewSettings` identity feeds a
 * card's render, and a fresh one redraws it.
 */
export function withSprayWallDim(options: readonly BoardLookOption[], dim: number | null): readonly BoardLookOption[] {
  if (dim === null) {
    return options;
  }
  return options.map((option) => {
    const settings = option.previewSettings;
    if (!settings || settings.mode === 'classic') {
      return option;
    }
    return {
      ...option,
      previewSettings: {
        ...settings,
        boardsesh: {
          ...settings.boardsesh,
          veil: dim > 0 ? 'custom' : 'off',
          veilOpacity: dim > 0 ? dim : settings.boardsesh.veilOpacity,
        },
      },
    };
  });
}

/**
 * Per-card preview settings, with every accessibility-owned field raised to the
 * climber's own value.
 *
 * Two reasons this is not just `option.previewSettings`. It keeps a climber's
 * role glyphs lit in every preview, and — because
 * `applyBoardLookOption` writes through the same merge — it makes the card an
 * honest promise: what it draws is what saving it produces.
 *
 * `undefined` for a value means "read the store", which is what
 * `useNativeClimbRender` does with an absent override.
 *
 * Callers MUST memoize this on `live`: the identities in the returned map feed
 * `renderSettingsOverride`, and a fresh object every render would re-fire every
 * card's overlay effect on every tick.
 *
 * `previous` is the last call's inputs and answer. An option that is the same
 * object as before, under the same `live`, keeps the entry it had, so a caller
 * that replaces one option (the spray look step's dim drag) re-draws one card,
 * not the rail.
 */
export function buildBoardLookPreviewSettings(
  options: readonly BoardLookOption[],
  live: BoardRenderSettings,
  previous?: BoardLookPreviewSettingsMemo | null,
): ReadonlyMap<BoardLookOptionId, BoardRenderSettings | undefined> {
  const reusable = previous && previous.live === live ? previous : null;
  const previews = new Map<BoardLookOptionId, BoardRenderSettings | undefined>();
  for (const option of options) {
    if (reusable && reusable.options.includes(option) && reusable.settings.has(option.id)) {
      previews.set(option.id, reusable.settings.get(option.id));
      continue;
    }
    previews.set(
      option.id,
      option.previewSettings ? mergePresetPreservingAccessibility(option.previewSettings, live) : undefined,
    );
  }
  return previews;
}

/** What `buildBoardLookPreviewSettings` was last given and gave back. */
export type BoardLookPreviewSettingsMemo = {
  options: readonly BoardLookOption[];
  live: BoardRenderSettings;
  settings: ReadonlyMap<BoardLookOptionId, BoardRenderSettings | undefined>;
};

/**
 * Which card the climber's current settings sit on.
 *
 * Classic wins outright: every Aura preset also carries a full `boardsesh`
 * knob bundle, so a climber on the classic drawing would otherwise match
 * whichever preset their untouched knobs happened to equal.
 *
 * `'default'` is normalised to `'aura'` before matching. It means "the app
 * default", which since 2.4 IS the Aura drawing — so a climber who has
 * never chosen a mode sits on whichever preset their knobs equal (the plain
 * `aura` one, on a fresh install), not on `'custom'`. Without this the
 * board-look step would open with nothing selected for its entire audience.
 *
 * Delegates the preset comparison to `matchingPresetId` rather than repeating
 * it, so the accessibility relaxation cannot drift between the two.
 */
export function matchingBoardLookOptionId(settings: BoardRenderSettings): BoardLookOptionId {
  if (settings.mode === 'classic') {
    return 'classic';
  }
  return matchingPresetId(settings.mode === 'default' ? { ...settings, mode: 'aura' } : settings);
}

/**
 * The cards this build can actually draw.
 *
 * On a build whose renderer can't draw the Boardsesh look (`false`), every card
 * that needs it is a lie, so they drop out. `null` means not probed yet, and
 * keeps them all rather than flashing a shorter list.
 */
export function drawableBoardLookOptions(
  options: readonly BoardLookOption[],
  boardseshRendererAvailable: boolean | null,
): readonly BoardLookOption[] {
  return boardseshRendererAvailable === false ? options.filter((option) => !option.requiresBoardseshRenderer) : options;
}

/**
 * The settings card that names what the climber's boards look like on this
 * build, for a one-word summary such as the Settings root's Board look value.
 *
 * Their own card where this build draws it. A build without the Boardsesh
 * renderer draws Classic whatever was picked (`resolveEffectiveRenderSettings`),
 * so there it is Classic, never the Aura look they chose but can't see.
 * `undefined` if that card is not one this build can draw.
 */
export function renderedBoardLookOption(
  settings: BoardRenderSettings,
  boardseshRendererAvailable: boolean | null,
): BoardLookOption | undefined {
  const id = boardseshRendererAvailable === false ? 'classic' : matchingBoardLookOptionId(settings);
  return drawableBoardLookOptions(BOARD_LOOK_SETTINGS_OPTIONS, boardseshRendererAvailable).find(
    (option) => option.id === id,
  );
}

/**
 * Apply a card. The one write path both surfaces use, so the two can't drift.
 *
 * `'classic'` writes ONLY the mode: a climber who switches to the classic
 * drawing and back should find their Aura knobs where they left them.
 * `'custom'` lands them on the plain Aura bundle and the caller then opens
 * the Board look screen, so every slider they touch changes something visible.
 */
export async function applyBoardLookOption(id: BoardLookOptionId): Promise<void> {
  if (id === 'classic') {
    await setBoardRenderModePreference('classic');
    return;
  }
  await applyBoardRenderPreset(id === 'custom' ? 'aura' : id);
}
