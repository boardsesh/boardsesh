import { describe, it, expect } from 'vitest';
import { deriveNextButtonView } from '../save-button-view';
import type { SaveButtonState } from '../use-create-climb-screen';

// Identity translate: labels come back as the i18n key, so each test asserts
// both the resolved label path and the rest of the view in one shot.
const t = (key: string) => key;

describe('deriveNextButtonView', () => {
  it('ready: Next, enabled, with nothing more to say', () => {
    expect(deriveNextButtonView('ready', t, true)).toEqual({
      label: 'mobile.create.wizard.next',
      accessibilityLabel: 'mobile.create.wizard.next',
      disabled: false,
      loading: false,
      icon: null,
      accessibilityHint: null,
    });
  });

  it('not ready: disabled, and a screen reader hears why', () => {
    expect(deriveNextButtonView('ready', t, false)).toMatchObject({
      disabled: true,
      icon: null,
      accessibilityHint: 'mobile.create.wizard.nextHint',
    });
  });

  it.each(['saving', 'justSaved', 'login'] as SaveButtonState[])(
    'never spins or changes its word on step 1 (%s)',
    (state) => {
      expect(deriveNextButtonView(state, t, true)).toMatchObject({
        label: 'mobile.create.wizard.next',
        loading: false,
        disabled: false,
      });
    },
  );

  it('past the edit window: locked, with the reason, whatever the holds say', () => {
    expect(deriveNextButtonView('editLocked', t, true)).toEqual({
      label: 'mobile.create.wizard.next',
      accessibilityLabel: 'mobile.create.wizard.next',
      disabled: true,
      loading: false,
      icon: 'lock',
      accessibilityHint: 'createClimbForm.alerts.editWindowExpired',
    });
  });

  it('a lock and a plain not-ready never look alike', () => {
    expect(deriveNextButtonView('ready', t, false).icon).toBeNull();
    expect(deriveNextButtonView('editLocked', t, false).icon).toBe('lock');
  });
});
