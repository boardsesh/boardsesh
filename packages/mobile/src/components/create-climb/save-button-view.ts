import type { SaveButtonState } from './use-create-climb-screen';

/** Minimal translate signature so this stays a pure, renderer-free util. */
export type TranslateSave = (key: string) => string;

export type SaveButtonView = {
  /** What the top-bar button says. */
  label: string;
  /** What a screen reader says, when it says more than the label. */
  accessibilityLabel: string;
  /** Whether the press is refused: locked from editing, or the climb is not ready. */
  disabled: boolean;
  /** A spinner stands in for the label while the save is in flight. */
  loading: boolean;
  /** A glyph before the label: the lock on a climb past its edit window. */
  icon: 'lock' | null;
  /** Why the button is the way it is, for a screen reader. */
  accessibilityHint: string | null;
};

/**
 * Step 1's Next: moves on to Details once the holds can go public (a start and
 * a finish, no lost-hold rings). Never busy: a save never runs from step 1, the
 * background autosave included (it has no button). Locked past the edit window.
 */
export function deriveNextButtonView(state: SaveButtonState, t: TranslateSave, climbReady = true): SaveButtonView {
  const label = t('mobile.create.wizard.next');
  if (state === 'editLocked') {
    return {
      label,
      accessibilityLabel: label,
      disabled: true,
      loading: false,
      icon: 'lock',
      accessibilityHint: t('createClimbForm.alerts.editWindowExpired'),
    };
  }
  return {
    label,
    accessibilityLabel: label,
    disabled: !climbReady,
    loading: false,
    icon: null,
    // A disabled Next is never mute: the status under the title names the
    // missing start or finish, and a screen reader hears it here.
    accessibilityHint: climbReady ? null : t('mobile.create.wizard.nextHint'),
  };
}
