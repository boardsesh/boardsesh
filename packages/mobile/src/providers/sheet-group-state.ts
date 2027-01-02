import type { DiagnosticOperation } from '../lib/mobile-diagnostics';

export type InFlight = {
  diagnostic: DiagnosticOperation;
  op: 'present' | 'dismiss';
  id: string;
  timer: ReturnType<typeof setTimeout>;
  /** True when an accurate native `onDismiss` is expected to resolve this settle
   * (an iOS coordinator- or user-driven dismiss of a still-registered sheet). If
   * the ceiling timer fires first for one of these, the animation genuinely
   * outran the ceiling — the one case the __DEV__ warning is meant to catch.
   * False on Android (no native signal) and for unmount teardowns (the
   * registration is gone, so notifyFullyDismissed can never match). */
  expectNative: boolean;
  /** Native teardown finished, but dependent children still guard the presenter. */
  settledViaCeiling?: boolean;
};

export type GroupState = {
  /** The sheet currently presented (a present transition has settled and no
   * dismiss has settled since). Null = nothing up in this group. */
  presentedId: string | null;
  inFlight: InFlight | null;
  /** An iOS dismiss that settled on the ceiling. No present until it is gone (LATE_DISMISS_HOLD_MS). */
  lateDismiss: { id: string; timer: ReturnType<typeof setTimeout> } | null;
};

/** A sheet of this group may still be on the screen. */
export const isOnScreen = ({ presentedId, inFlight, lateDismiss }: GroupState) =>
  presentedId !== null || inFlight !== null || lateDismiss !== null;

/** Ends the wait for a late dismiss. */
export function endLateDismiss(state: GroupState): void {
  clearTimeout(state.lateDismiss?.timer);
  state.lateDismiss = null;
}
