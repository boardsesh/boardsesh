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

/** Room under the safe area for ✕ and ⌖. */
export const MAP_CONTROLS_HEIGHT = 60;
