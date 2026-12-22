import type { GymPanelDetent, GymPanelGeometry } from '../gym-directory/use-gym-panel-gesture';

export type { GymPanelDetent };

/** Pick A1 (verdict §10.1): peek 178 pt, half the screen, full to 60 pt under the safe area. */
export const GYM_MAP_PANEL_GEOMETRY: GymPanelGeometry = {
  lowVisible: 178,
  mediumFraction: 0.5,
  highGapBelowSafeTop: 60,
};

/**
 * Tapping the handle steps up one height; at full it drops back to peek.
 * Without a map there is no peek, so full drops to half.
 */
export function nextDetentOnTap(detent: GymPanelDetent, hasPeek = true): GymPanelDetent {
  if (detent === 'low') {
    return 'medium';
  }
  if (detent === 'medium') {
    return 'high';
  }
  return hasPeek ? 'low' : 'medium';
}

/** VoiceOver and TalkBack's increment and decrement on the handle; half is the floor without a map. */
export function detentAfterAdjust(
  detent: GymPanelDetent,
  action: 'increment' | 'decrement',
  hasPeek = true,
): GymPanelDetent {
  if (action === 'increment') {
    return detent === 'low' ? 'medium' : 'high';
  }
  if (detent === 'high') {
    return 'medium';
  }
  return hasPeek ? 'low' : 'medium';
}

/**
 * Verdict §10.1: a row tap never changes the panel's height; a pin tap at
 * peek nudges it to half so the place card shows. The camera aims above the
 * height the panel is about to have, not the one it had.
 */
export function panelAfterPick(
  section: 'list' | 'map_pin',
  detent: GymPanelDetent,
): { detent: GymPanelDetent; nudge: boolean } {
  const nudge = section === 'map_pin' && detent === 'low';
  return { detent: nudge ? 'medium' : detent, nudge };
}

/**
 * Where a town picked from the search leaves the panel: the height it had
 * before the field raised it to full, with peek raised to half so the rows show.
 */
export function panelAfterSearchPick(beforeSearch: GymPanelDetent): GymPanelDetent {
  return beforeSearch === 'low' ? 'medium' : beforeSearch;
}

/**
 * Where a gym picked from the search (a row or Enter) leaves the panel: half,
 * whatever it had before, so its card and its pin above the panel both show,
 * as after a pin tap. At full the card hid the map (a07b).
 */
export const PANEL_AFTER_SEARCH_GYM_PICK: GymPanelDetent = 'medium';

/**
 * The handle's touch target, around a bar that keeps its size (the sheet
 * grabber). 44 pt tall from the panel's top edge, since a touch above the
 * panel never reaches it, and wide enough to hit without aiming.
 */
export const GYM_MAP_HANDLE_TARGET = { width: 160, height: 44 } as const;

/**
 * Where the search field's floating suggestions must end, measured from the
 * field's top: the full panel's bottom edge, which is the keyboard's top while
 * you type (`panelBox` is the window above the keyboard). The field sits one
 * handle target under the panel's top: the target's negative margin cancels
 * the header's gap.
 */
export function gymMapSuggestionsBottom(panelBox: number, safeTop: number): number {
  return panelBox - safeTop - GYM_MAP_PANEL_GEOMETRY.highGapBelowSafeTop - GYM_MAP_HANDLE_TARGET.height;
}

/** Room under the safe area for ✕ and ⌖. */
export const MAP_CONTROLS_HEIGHT = 60;
