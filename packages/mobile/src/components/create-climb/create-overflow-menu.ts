import type { AppMenuAction } from '../AppMenu.types';

/** What the climber picked. The header maps a tapped index back to one of these. */
export type CreateOverflowAction = 'makeRoute' | 'makeBoulder' | 'toggleHoldList' | 'newClimb';

export type CreateOverflowRow = AppMenuAction & { action: CreateOverflowAction };

export type CreateOverflowMenuState = {
  /** False on a board whose climbs can only ever hold one frame (Woods). */
  supportsMultiFrame: boolean;
  /** Whether the setter has switched this climb into route mode. */
  routeMode: boolean;
  frameCount: number;
  holdListVisible: boolean;
};

/** Translate hook shaped like `react-i18next`'s `t`, so the builder stays pure. */
type Translate = (key: string, params?: Record<string, number | string>) => string;

/**
 * The rows the creator's overflow (⋯) menu shows, for one editor state.
 *
 * Pure and total so the row set can be unit-tested per state — the menu is the
 * only way to reach route mode, so "which rows exist when" is behaviour, not
 * presentation.
 *
 * Frame commands are deliberately NOT here. Delete lived in this menu for one
 * revision, next to the mode switch that created the frames — a board's height
 * from the strip it acts on, and a second door to an action the transport card
 * now shows inline as a `−` beside its `+`. The menu owns what a climb IS; the
 * card owns what its frames are.
 *
 * Two rules the row order encodes:
 *
 * - **Woods gets no route rows at all.** Its packet builder rejects the comma a
 *   second frame introduces, so offering the mode would be offering a climb that
 *   cannot be sent to the wall.
 * - **Leaving route mode is blocked, not hidden, above one frame.** Frames are
 *   absolute snapshots: "keep frame 1" would discard every hold painted after the
 *   start position, and flattening would silently rewrite the climb. Neither is
 *   an honest answer to a menu tap, so the row stays visible, disabled, and says
 *   what to do instead — a hidden row would just read as a missing feature.
 */
export function buildCreateOverflowMenu(state: CreateOverflowMenuState, t: Translate): CreateOverflowRow[] {
  const rows: CreateOverflowRow[] = [];

  if (state.supportsMultiFrame) {
    if (!state.routeMode && state.frameCount === 1) {
      rows.push({
        action: 'makeRoute',
        label: t('mobile.create.routeMenu.makeRoute'),
        systemIcon: 'film.stack',
      });
    } else {
      const canLeave = state.frameCount === 1;
      rows.push({
        action: 'makeBoulder',
        label: canLeave ? t('mobile.create.routeMenu.makeBoulder') : t('mobile.create.routeMenu.makeBoulderBlocked'),
        systemIcon: 'square.stack',
        disabled: !canLeave,
      });
    }
  }

  rows.push({
    action: 'toggleHoldList',
    label: state.holdListVisible ? t('mobile.boardAccessibility.showBoard') : t('mobile.boardAccessibility.showList'),
    systemIcon: state.holdListVisible ? 'square.grid.3x3' : 'list.bullet',
  });

  rows.push({
    action: 'newClimb',
    // Says what it does: the climb on screen (and its draft) goes, and a blank
    // board comes back. A trash glyph, never the `+` that adds a frame.
    label: t('mobile.create.wizard.discard.menu'),
    systemIcon: 'trash',
    destructive: true,
  });

  return rows;
}
