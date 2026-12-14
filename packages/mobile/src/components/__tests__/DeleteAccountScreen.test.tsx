// @vitest-environment jsdom
vi.mock('../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, useSyncExternalStore, type ReactNode } from 'react';

// DeleteAccountScreen drives the App Store-required account-deletion flow, so
// pin its risk areas: the confirm button gates on the exact "DELETE" phrase AND
// on the climb-info fetch finishing, the setter-name toggle only appears when
// there are published climbs, and the success/error branches sign out / toast.
// Following the repo's component-test convention: mock react-native to DOM and
// stub the leaf components + providers so this stays a focused unit test.

const ctrl = vi.hoisted(() => ({
  credentialGeneration: 1,
  infoData: undefined as number | undefined,
  infoLoading: false,
  mutateAsync: vi.fn(),
  signOut: vi.fn(),
  showToast: vi.fn(),
  back: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => ctrl.credentialGeneration,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === ctrl.credentialGeneration,
}));

type AnyProps = Record<string, unknown> & { children?: ReactNode };

const keyboard = vi.hoisted(() => ({
  platform: 'ios',
  listeners: new Map<string, (event: { endCoordinates: { height: number } }) => void>(),
}));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 96 }));

vi.mock('react-native', () => ({
  Keyboard: {
    addListener: (name: string, callback: (event: { endCoordinates: { height: number } }) => void) => {
      keyboard.listeners.set(name, callback);
      return { remove: () => keyboard.listeners.delete(name) };
    },
  },
  LayoutAnimation: { configureNext: vi.fn() },
  KeyboardAvoidingView: ({
    children,
    behavior,
    keyboardVerticalOffset,
  }: {
    children?: ReactNode;
    behavior?: string;
    keyboardVerticalOffset?: number;
  }) =>
    createElement(
      'div',
      { 'data-keyboard-avoiding': true, 'data-behavior': behavior ?? '', 'data-offset': keyboardVerticalOffset },
      children,
    ),
  View: ({ children }: AnyProps) => createElement('div', {}, children),
  ScrollView: ({
    children,
    contentContainerStyle,
    automaticallyAdjustKeyboardInsets,
  }: {
    children?: ReactNode;
    contentContainerStyle?: unknown;
    automaticallyAdjustKeyboardInsets?: boolean;
  }) =>
    createElement(
      'div',
      {
        'data-scroll-view': true,
        'data-content-style': JSON.stringify(contentContainerStyle),
        'data-automatic-keyboard': String(automaticallyAdjustKeyboardInsets),
      },
      children,
    ),
  TextInput: ({ value, onChangeText, editable, placeholder, accessibilityLabel }: AnyProps) =>
    createElement('input', {
      'aria-label': accessibilityLabel as string,
      placeholder: placeholder as string,
      value: value as string,
      disabled: editable === false,
      onChange: (event: { target: { value: string } }) => (onChangeText as (next: string) => void)(event.target.value),
    }),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
  // theme/tokens transitively imports theme/colors, which reads Platform.OS and
  // PlatformColor at module load — provide enough for that to evaluate.
  Platform: {
    get OS() {
      return keyboard.platform;
    },
    select: (spec: Record<string, unknown>) => spec.ios,
  },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));

vi.mock('expo-router', () => ({ useRouter: () => ({ back: ctrl.back }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('graphql-request', () => ({ ClientError: class ClientError extends Error {} }));
vi.mock('../../lib/error-reporting', () => ({ reportError: (...args: unknown[]) => ctrl.reportError(...args) }));

vi.mock('../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: {
      label: '#000',
      secondaryLabel: '#555',
      tertiaryLabel: '#999',
      secondaryBackground: '#fff',
      tertiaryBackground: '#eee',
      separator: '#ccc',
    },
    brandColors: { error: '#c00' },
  }),
}));
vi.mock('../../providers/toast-provider', () => ({ useToast: () => ({ showToast: ctrl.showToast }) }));
vi.mock('../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 28 }),
}));
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ signOut: ctrl.signOut }) }));
vi.mock('../../lib/graphql/hooks', () => ({
  useDeleteAccountInfo: () => ({ data: ctrl.infoData, isLoading: ctrl.infoLoading }),
  useDeleteAccount: () => ({ mutateAsync: ctrl.mutateAsync }),
}));

// Leaf components → minimal DOM exposing the props the assertions need.
vi.mock('../Text', () => ({ Text: ({ children }: AnyProps) => createElement('span', {}, children) }));
vi.mock('../SwitchRow', () => ({
  SwitchRow: ({ label, value, onValueChange, disabled }: AnyProps) =>
    createElement(
      'button',
      {
        'data-testid': 'setter-toggle',
        disabled: disabled as boolean,
        onClick: () => (onValueChange as (next: boolean) => void)(!(value as boolean)),
      },
      label as string,
    ),
}));
// The confirm lives in the native header. The hook hands it to a store, and a
// probe rendered beside the screen draws it as a button.
type HeaderTrailing = {
  label: string;
  accessibilityLabel?: string;
  destructive?: boolean;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
};
const header = vi.hoisted(() => {
  let trailing: HeaderTrailing | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => trailing,
    set: (next: HeaderTrailing | null) => {
      trailing = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock('../../hooks/use-header-actions', async () => {
  const { useLayoutEffect } = await import('react');
  return {
    useHeaderActions: ({ trailing }: { trailing?: HeaderTrailing | null }) => {
      useLayoutEffect(() => header.set(trailing ?? null));
    },
  };
});

function HeaderProbe() {
  const trailing = useSyncExternalStore(header.subscribe, header.get);
  if (!trailing) {
    return null;
  }
  return createElement(
    'button',
    {
      'data-testid': trailing.accessibilityLabel ?? trailing.label,
      'data-destructive': String(Boolean(trailing.destructive)),
      disabled: Boolean(trailing.disabled || trailing.loading),
      onClick: trailing.onPress,
    },
    trailing.label,
  );
}

function renderScreen() {
  return render(
    <>
      <DeleteAccountScreen />
      <HeaderProbe />
    </>,
  );
}

import { DeleteAccountScreen } from '../DeleteAccountScreen';

const CONFIRM_BTN = 'deleteAccount.dialog.confirm';
const CONFIRM_PLACEHOLDER = 'deleteAccount.dialog.confirmPlaceholder';

beforeEach(() => {
  ctrl.credentialGeneration = 1;
  keyboard.platform = 'ios';
  keyboard.listeners.clear();
  ctrl.infoData = 0;
  ctrl.infoLoading = false;
  ctrl.mutateAsync.mockReset().mockResolvedValue({
    deleted: true,
    intent: { credentialGeneration: 1, userId: 'owner-a' },
  });
  ctrl.signOut.mockReset().mockResolvedValue(undefined);
  ctrl.showToast.mockReset();
  ctrl.back.mockReset();
  ctrl.reportError.mockReset();
  header.set(null);
});

function typeConfirm(getByPlaceholderText: (text: string) => HTMLElement, value: string) {
  fireEvent.change(getByPlaceholderText(CONFIRM_PLACEHOLDER), { target: { value } });
}

describe('DeleteAccountScreen', () => {
  it('puts the red confirm in the header, not after the form', () => {
    const { getByTestId } = renderScreen();
    const confirm = getByTestId(CONFIRM_BTN);
    expect(confirm.textContent).toBe('common:actions.delete');
    expect(confirm.getAttribute('data-destructive')).toBe('true');
  });

  it('uses header-offset iOS keyboard avoidance without double-counting keyboard insets', () => {
    const { container } = renderScreen();
    const avoiding = container.querySelector('[data-keyboard-avoiding]');
    expect(avoiding?.getAttribute('data-behavior')).toBe('padding');
    expect(avoiding?.getAttribute('data-offset')).toBe('96');
    expect(container.querySelector('[data-scroll-view]')?.getAttribute('data-automatic-keyboard')).toBe('undefined');
    expect(keyboard.listeners.size).toBe(0);
  });

  it('adds and clears Android keyboard space while preserving bottom chrome', () => {
    keyboard.platform = 'android';
    const { container, unmount } = renderScreen();
    const padding = () => {
      const styles = JSON.parse(
        container.querySelector('[data-scroll-view]')?.getAttribute('data-content-style') ?? '[]',
      ) as { paddingBottom?: number }[];
      return styles.find((style) => style.paddingBottom !== undefined)?.paddingBottom;
    };
    expect(padding()).toBe(44);
    act(() => keyboard.listeners.get('keyboardDidShow')?.({ endCoordinates: { height: 300 } }));
    expect(padding()).toBe(344);
    act(() => keyboard.listeners.get('keyboardDidHide')?.({ endCoordinates: { height: 0 } }));
    expect(padding()).toBe(44);
    unmount();
    expect(keyboard.listeners.size).toBe(0);
  });

  it('has no Cancel button in the body: back is cancel', () => {
    const { queryByTestId, getByTestId } = renderScreen();
    expect(queryByTestId('deleteAccount.dialog.cancel')).toBeNull();
    expect(getByTestId(CONFIRM_BTN)).not.toBeNull();
  });

  it('enables the confirm button only once "DELETE" is typed exactly', () => {
    const { getByTestId, getByPlaceholderText } = renderScreen();
    const confirm = getByTestId(CONFIRM_BTN) as HTMLButtonElement;

    expect(confirm.disabled).toBe(true);
    typeConfirm(getByPlaceholderText, 'delete'); // wrong case
    expect(confirm.disabled).toBe(true);
    typeConfirm(getByPlaceholderText, 'DELETE');
    expect(confirm.disabled).toBe(false);
  });

  it('keeps the confirm button disabled while climb info is still loading', () => {
    // Regression guard for the slow-connection race: count reads as 0 (toggle
    // hidden) until the fetch resolves, so deletion must stay blocked meanwhile.
    ctrl.infoLoading = true;
    const { getByTestId, getByPlaceholderText, queryByTestId } = renderScreen();

    typeConfirm(getByPlaceholderText, 'DELETE');
    expect((getByTestId(CONFIRM_BTN) as HTMLButtonElement).disabled).toBe(true);
    expect(queryByTestId('setter-toggle')).toBeNull();
  });

  it('shows the setter-name toggle only when there are published climbs', () => {
    ctrl.infoData = 0;
    const withoutClimbs = renderScreen();
    expect(withoutClimbs.queryByTestId('setter-toggle')).toBeNull();
    withoutClimbs.unmount();

    ctrl.infoData = 3;
    const withClimbs = renderScreen();
    expect(withClimbs.queryByTestId('setter-toggle')).not.toBeNull();
  });

  it('deletes with the chosen setter-name option then signs out', async () => {
    ctrl.infoData = 2;
    const { getByTestId, getByPlaceholderText } = renderScreen();

    fireEvent.click(getByTestId('setter-toggle')); // opt in to removing setter name
    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));

    await waitFor(() =>
      expect(ctrl.signOut).toHaveBeenCalledWith('account_deleted', {
        credentialGeneration: 1,
        userId: 'owner-a',
      }),
    );
    expect(ctrl.mutateAsync).toHaveBeenCalledWith({ input: { removeSetterName: true }, credentialGeneration: 1 });
  });

  it('does not sign out when the server did not confirm deletion', async () => {
    ctrl.mutateAsync.mockResolvedValue({ deleted: false });
    const { getByTestId, getByPlaceholderText } = renderScreen();
    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));

    await waitFor(() => expect(ctrl.showToast).toHaveBeenCalledWith('deleteAccount.error', 'error'));
    expect(ctrl.signOut).not.toHaveBeenCalled();
    expect((getByTestId(CONFIRM_BTN) as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not sign out B when A deletion succeeds after the credential owner changes', async () => {
    let finishDeletion: (result: {
      deleted: true;
      intent: { credentialGeneration: number; userId: string };
    }) => void = () => {};
    ctrl.mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishDeletion = resolve;
        }),
    );
    const { getByTestId, getByPlaceholderText } = renderScreen();
    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));
    ctrl.credentialGeneration = 2;

    await act(async () => {
      finishDeletion({ deleted: true, intent: { credentialGeneration: 1, userId: 'owner-a' } });
    });

    expect(ctrl.signOut).not.toHaveBeenCalled();
    expect(ctrl.showToast).not.toHaveBeenCalled();
    expect((getByPlaceholderText(CONFIRM_PLACEHOLDER) as HTMLInputElement).value).toBe('');
    expect((getByTestId(CONFIRM_BTN) as HTMLButtonElement).disabled).toBe(true);
  });

  it('discards A deletion error after B takes ownership instead of changing B confirmation', async () => {
    let rejectDeletion: (error: Error) => void = () => {};
    ctrl.mutateAsync.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectDeletion = reject;
        }),
    );
    const { getByTestId, getByPlaceholderText } = renderScreen();
    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));
    ctrl.credentialGeneration = 2;

    await act(async () => {
      rejectDeletion(new Error('old A request failed'));
    });

    expect(ctrl.signOut).not.toHaveBeenCalled();
    expect(ctrl.showToast).not.toHaveBeenCalled();
    expect(ctrl.reportError).not.toHaveBeenCalled();
    expect((getByPlaceholderText(CONFIRM_PLACEHOLDER) as HTMLInputElement).value).toBe('');
  });

  it('does not show a deletion-failed toast when only the post-delete signOut fails', async () => {
    // Deletion succeeded server-side; only local cleanup threw. Re-labelling that
    // as "deletion failed" (and re-enabling the form) would be misleading.
    ctrl.signOut.mockRejectedValue(new Error('keychain locked'));
    const { getByTestId, getByPlaceholderText } = renderScreen();

    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));

    await waitFor(() => expect(ctrl.reportError).toHaveBeenCalled());
    expect(ctrl.mutateAsync).toHaveBeenCalled();
    expect(ctrl.showToast).not.toHaveBeenCalled();
    // Form stays in its deleting state — the account is gone, no retry.
    expect((getByTestId(CONFIRM_BTN) as HTMLButtonElement).disabled).toBe(true);
  });

  it('surfaces a deletion failure as an error toast and stays signed in', async () => {
    ctrl.mutateAsync.mockRejectedValue(new Error('server exploded'));
    const { getByTestId, getByPlaceholderText } = renderScreen();

    typeConfirm(getByPlaceholderText, 'DELETE');
    fireEvent.click(getByTestId(CONFIRM_BTN));

    await waitFor(() => expect(ctrl.showToast).toHaveBeenCalledWith('deleteAccount.error', 'error'));
    expect(ctrl.signOut).not.toHaveBeenCalled();
    expect(ctrl.reportError).toHaveBeenCalled();
  });
});
