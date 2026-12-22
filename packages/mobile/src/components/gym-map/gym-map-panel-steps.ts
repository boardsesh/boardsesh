import type { GymPanelDetent, GymPanelGeometry } from '../gym-directory/use-gym-panel-gesture';

export type { GymPanelDetent };

/** Pick A1 (verdict §10.1): peek 178 pt, half the screen, full to 60 pt under the safe area. */
export const GYM_MAP_PANEL_GEOMETRY: GymPanelGeometry = {
  lowVisible: 178,
  mediumFraction: 0.5,
  highGapBelowSafeTop: 60,
};

/** Tapping the handle steps up one height; at full it drops back to peek. */
export function nextDetentOnTap(detent: GymPanelDetent): GymPanelDetent {
  if (detent === 'low') {
    return 'medium';
  }
  return detent === 'medium' ? 'high' : 'low';
}

/** VoiceOver and TalkBack's increment and decrement on the handle. */
export function detentAfterAdjust(detent: GymPanelDetent, action: 'increment' | 'decrement'): GymPanelDetent {
  if (action === 'increment') {
    return detent === 'low' ? 'medium' : 'high';
  }
  return detent === 'high' ? 'medium' : 'low';
}

/** Room under the safe area for ✕ and ⌖. */
export const MAP_CONTROLS_HEIGHT = 60;
