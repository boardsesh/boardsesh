// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type NativeFieldProps = {
  onFocusChange?: (focused: boolean) => void;
  onSelectionChange?: (selection: { start: number; end: number }) => void;
  onTextChange: (text: string) => void;
};

const mocks = vi.hoisted(() => ({
  platform: { OS: 'ios', Version: '18.7.8' },
  nativeField: vi.fn<(props: NativeFieldProps) => null>(),
  nativeSet: vi.fn<(text: string) => void>(),
  breadcrumb: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: mocks.platform,
  StyleSheet: { create: <Styles,>(styles: Styles) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('@expo/ui', () => ({
  Host: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('@expo/ui/swift-ui', () => ({
  TextField: mocks.nativeField,
  SecureField: mocks.nativeField,
  useNativeState: () => ({ set: mocks.nativeSet }),
}));
vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  accessibilityIdentifier: vi.fn(),
  accessibilityLabel: vi.fn(),
  autocorrectionDisabled: vi.fn(),
  disabled: vi.fn(),
  frame: vi.fn(),
  font: vi.fn(),
  keyboardType: vi.fn(),
  onSubmit: vi.fn(),
  submitLabel: vi.fn(),
  textContentType: vi.fn(),
  textFieldStyle: vi.fn(),
  textInputAutocapitalization: vi.fn(),
  tint: vi.fn(),
}));
vi.mock('../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primaryFill: '#6D28D9' } }),
}));
vi.mock('../Text', () => ({ Text: () => null }));
vi.mock('../../lib/error-reporting', () => ({ addErrorBreadcrumb: mocks.breadcrumb }));

import { AuthTextInput } from '../AuthTextInput.ios';

function nativeField(): NativeFieldProps {
  const props = mocks.nativeField.mock.lastCall?.[0];
  if (!props) {
    throw new Error('SwiftUI text field was never rendered');
  }
  return props;
}

const category = 'edit-profile-text-selection';

beforeEach(() => {
  Object.assign(mocks.platform, { OS: 'ios', Version: '18.7.8' });
  vi.clearAllMocks();
  mocks.nativeField.mockReturnValue(null);
});

describe('iOS Edit Profile text diagnostics', () => {
  it('records a focused external replacement before scheduling the same native write', () => {
    const onChangeText = vi.fn();
    const initialName = 'Pénélope 👩🏽‍🚀';
    const replacement = 'Jo';
    const { rerender } = render(
      <AuthTextInput
        label="Display Name"
        value={initialName}
        onChangeText={onChangeText}
        profileDiagnosticField="display-name"
      />,
    );
    act(() => {
      nativeField().onFocusChange?.(true);
      nativeField().onSelectionChange?.({ start: 3, end: 10 });
    });
    rerender(
      <AuthTextInput
        label="Display Name"
        value={replacement}
        onChangeText={onChangeText}
        profileDiagnosticField="display-name"
      />,
    );
    expect(mocks.breadcrumb.mock.lastCall).toEqual([
      {
        category,
        message: 'external write',
        data: { field: 'display-name', focus: 'focused', selection: 'range', transition: 'shortened' },
      },
    ]);
    expect(mocks.breadcrumb.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.nativeSet.mock.invocationCallOrder[0]);
    expect(mocks.nativeSet.mock.calls).toEqual([[replacement]]);
    expect(onChangeText).not.toHaveBeenCalled();
  });

  it('records one native edit after a range per focus without mirroring a native edit', () => {
    const onChangeText = vi.fn();
    const { rerender } = render(
      <AuthTextInput
        label="Display Name"
        value="A name"
        onChangeText={onChangeText}
        profileDiagnosticField="display-name"
      />,
    );
    act(() => {
      nativeField().onFocusChange?.(true);
      nativeField().onSelectionChange?.({ start: 1, end: 1 });
      nativeField().onTextChange('A longer name');
      nativeField().onSelectionChange?.({ start: 3, end: 10 });
      nativeField().onSelectionChange?.({ start: 2, end: 10 });
      nativeField().onSelectionChange?.({ start: 0, end: 0 });
      nativeField().onTextChange('');
      nativeField().onSelectionChange?.({ start: 2, end: 3 });
      nativeField().onTextChange('B');
      nativeField().onFocusChange?.(false);
    });
    rerender(
      <AuthTextInput
        label="Display Name"
        value="B"
        onChangeText={onChangeText}
        profileDiagnosticField="display-name"
      />,
    );
    expect(mocks.breadcrumb.mock.calls.map(([breadcrumb]) => breadcrumb)).toEqual([
      { category, message: 'focus changed', data: { field: 'display-name', focus: 'focused', selection: 'unknown' } },
      { category, message: 'range observed', data: { field: 'display-name', focus: 'focused', selection: 'range' } },
      {
        category,
        message: 'native edit after range',
        data: { field: 'display-name', focus: 'focused', selection: 'caret', transition: 'cleared' },
      },
      { category, message: 'focus changed', data: { field: 'display-name', focus: 'blurred', selection: 'unknown' } },
    ]);
    expect(onChangeText.mock.calls).toEqual([['A longer name'], [''], ['B']]);
    expect(mocks.nativeSet).not.toHaveBeenCalled();
  });

  it('labels the external write to the read-only email field without capturing the address', () => {
    const onChangeText = vi.fn();
    const { rerender } = render(
      <AuthTextInput
        label="Email"
        value=""
        editable={false}
        onChangeText={onChangeText}
        profileDiagnosticField="read-only-email"
      />,
    );
    rerender(
      <AuthTextInput
        label="Email"
        value="climber@example.com"
        editable={false}
        onChangeText={onChangeText}
        profileDiagnosticField="read-only-email"
      />,
    );
    expect(mocks.breadcrumb.mock.calls).toEqual([
      [
        {
          category,
          message: 'external write',
          data: {
            field: 'read-only-email',
            focus: 'unknown',
            selection: 'unknown',
            transition: 'lengthened',
          },
        },
      ],
    ]);
  });

  it('deduplicates the same external transition without dropping native writes', () => {
    const props = { label: 'Display Name', onChangeText: vi.fn(), profileDiagnosticField: 'display-name' } as const;
    const { rerender } = render(<AuthTextInput {...props} value="First" />);
    rerender(<AuthTextInput {...props} value="Other" />);
    rerender(<AuthTextInput {...props} value="Third" />);
    expect(mocks.breadcrumb.mock.calls).toEqual([
      [
        {
          category,
          message: 'external write',
          data: { field: 'display-name', focus: 'unknown', selection: 'unknown', transition: 'same-length' },
        },
      ],
    ]);
    expect(mocks.nativeSet.mock.calls).toEqual([['Other'], ['Third']]);
  });

  it('keeps forwarding edits and external writes when Sentry fails', () => {
    const props = { label: 'Display Name', onChangeText: vi.fn(), profileDiagnosticField: 'display-name' } as const;
    const { rerender } = render(<AuthTextInput {...props} value="First" />);
    const throwFromBreadcrumb = () => {
      throw new Error('Sentry native bridge failed');
    };
    act(() => {
      nativeField().onFocusChange?.(true);
      nativeField().onSelectionChange?.({ start: 0, end: 5 });
      mocks.breadcrumb.mockImplementationOnce(throwFromBreadcrumb);
      nativeField().onTextChange('');
    });
    mocks.breadcrumb.mockImplementationOnce(throwFromBreadcrumb);
    rerender(<AuthTextInput {...props} value="Restored" />);
    expect(props.onChangeText.mock.calls).toEqual([['']]);
    expect(mocks.nativeSet.mock.calls).toEqual([['Restored']]);
  });

  it('records a selected edit when the first selection event arrives before focus', () => {
    render(
      <AuthTextInput
        label="Display Name"
        onChangeText={vi.fn()}
        profileDiagnosticField="display-name"
        value="Saved Name"
      />,
    );
    act(() => {
      nativeField().onSelectionChange?.({ start: 0, end: 10 });
      nativeField().onFocusChange?.(true);
      nativeField().onSelectionChange?.({ start: 0, end: 0 });
      nativeField().onTextChange('');
    });
    expect(mocks.breadcrumb.mock.lastCall).toEqual([
      {
        category,
        message: 'native edit after range',
        data: { field: 'display-name', focus: 'focused', selection: 'caret', transition: 'cleared' },
      },
    ]);
  });

  it.each([
    { OS: 'ios', Version: '26.5', profileDiagnosticField: 'display-name', secureTextEntry: false },
    { OS: 'android', Version: '18', profileDiagnosticField: 'display-name', secureTextEntry: false },
    { OS: 'ios', Version: '18.5', profileDiagnosticField: undefined, secureTextEntry: false },
    { OS: 'ios', Version: '18.5', profileDiagnosticField: 'display-name', secureTextEntry: true },
  ] as const)('keeps diagnostics off for %j', ({ OS, Version, profileDiagnosticField, secureTextEntry }) => {
    Object.assign(mocks.platform, { OS, Version });
    const onChangeText = vi.fn();
    const props = { label: 'Field', onChangeText, profileDiagnosticField, secureTextEntry };
    const { rerender } = render(<AuthTextInput {...props} value="Before" />);
    expect(nativeField().onSelectionChange).toBeUndefined();
    expect(nativeField().onFocusChange).toBeUndefined();
    rerender(<AuthTextInput {...props} value="After" />);
    expect(mocks.nativeSet.mock.calls).toEqual([['After']]);
    expect(mocks.breadcrumb).not.toHaveBeenCalled();
  });
});
