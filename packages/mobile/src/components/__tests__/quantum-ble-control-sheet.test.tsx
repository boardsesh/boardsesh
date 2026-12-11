// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { AccessibilityState } from 'react-native';

vi.mock('react-native', () => ({
  ActivityIndicator: () => createElement('span', { 'data-busy': 'true' }),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../ModalSheet', () => ({
  ModalSheet: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-sheet': 'true' }, children),
}));
type MockListRowProps = {
  title: string;
  subtitle?: string;
  onPress?: () => void;
  haptic?: boolean;
  disabled?: boolean;
  wrapSubtitle?: boolean;
  accessibilityState?: AccessibilityState;
};
// A pressable row is a button (as ListRow's PressableSurface); `disabled`
// keeps it a button that ignores the press, as ListRow does.
vi.mock('../ListRow', () => ({
  ListRow: ({ title, subtitle, onPress, haptic, disabled, wrapSubtitle, accessibilityState }: MockListRowProps) =>
    createElement(
      onPress ? 'button' : 'div',
      {
        onClick: onPress && !disabled ? onPress : undefined,
        'data-haptic': haptic === false ? 'false' : undefined,
        'aria-disabled': disabled ? 'true' : undefined,
        'aria-busy': accessibilityState?.busy ? 'true' : undefined,
        'data-wrap': wrapSubtitle ? 'true' : undefined,
      },
      subtitle ? `${title}:${subtitle}` : title,
    ),
}));
vi.mock('../InlineSheetError', () => ({
  InlineSheetError: ({ message, visible }: { message: string | null; visible: boolean }) =>
    visible && message ? createElement('p', { role: 'alert' }, message) : null,
}));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { error: '#f00' } }) }));
vi.mock('../../theme/tokens', () => ({ spacing: { 2: 8, 4: 16 } }));

import { QuantumBleControlSheet, type QuantumLayerControlRow } from '../ble/QuantumBleControlSheet';

const rows: QuantumLayerControlRow[] = [
  { slot: 0, colorKey: 'green', colorHex: '#00FF00', action: { kind: 'light' }, canPick: true },
  {
    slot: 1,
    colorKey: 'cyan',
    colorHex: '#00FFFF',
    action: { kind: 'active' },
    canPick: true,
  },
  {
    slot: 2,
    colorKey: 'magenta',
    colorHex: '#FF00FF',
    action: { kind: 'unavailable', reason: 'color-in-use' },
    canPick: false,
  },
];

const ownedRemoval = {
  controllerUserUuid: '10000000-0000-4000-8000-000000000001',
  controllerRouteUuid: '20000000-0000-4000-8000-000000000001',
  colorKey: 'cyan' as const,
  colorHex: '#00FFFF',
};

const props = {
  visible: true,
  rows,
  targetError: null,
  busyAction: null,
  removals: [ownedRemoval],
  actionError: null,
  onLayerPress: vi.fn(),
  onRemove: vi.fn(),
  onDisconnect: vi.fn(),
  onClose: vi.fn(),
};

const GREEN_ROW = 'lightControl.quantum.layerTitle:session:playView.wallControl.lightEveryClimb';
const ACTIVE_ROW = 'lightControl.quantum.layerTitle:lightControl.quantum.active';

beforeEach(() => {
  props.onLayerPress.mockClear();
  props.onRemove.mockClear();
  props.onDisconnect.mockClear();
  props.onClose.mockClear();
});

afterEach(cleanup);

describe('QuantumBleControlSheet', () => {
  it('offers explicit light/remove rows but disables a foreign color', () => {
    const { getByText } = render(<QuantumBleControlSheet {...props} />);

    fireEvent.click(getByText(GREEN_ROW));
    expect(props.onLayerPress).toHaveBeenLastCalledWith(rows[0]);
    fireEvent.click(getByText('lightControl.quantum.removeColor'));
    expect(props.onRemove).toHaveBeenLastCalledWith(ownedRemoval);
    fireEvent.click(getByText('lightControl.quantum.layerTitle:lightControl.quantum.foreign'));
    expect(props.onLayerPress).toHaveBeenCalledOnce();
  });

  it.each([{ removals: [] }, { removals: [ownedRemoval] }])('offers no wall-wide action with %j', ({ removals }) => {
    const { queryByText } = render(<QuantumBleControlSheet {...props} removals={removals} />);
    expect(queryByText(/clear|turnOffAll/i)).toBeNull();
    expect(Boolean(queryByText('lightControl.quantum.removeColor'))).toBe(removals.length > 0);
  });

  it('disconnects only from the labelled row and closes the sheet', () => {
    const { getByText } = render(<QuantumBleControlSheet {...props} />);
    fireEvent.click(getByText('lightControl.disconnect'));
    expect(props.onDisconnect).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  // Change 7: with nothing to light, the climber's own color is no button.
  it('makes a color row a button only when picking it lights a climb', () => {
    const { getByText } = render(
      <QuantumBleControlSheet
        {...props}
        rows={rows.map((row) => (row.action.kind === 'active' ? { ...row, canPick: false } : row))}
      />,
    );
    expect(getByText(ACTIVE_ROW).tagName).toBe('DIV');
    expect(getByText(GREEN_ROW).tagName).toBe('BUTTON');
  });

  // The queue can empty while a pick is in flight: every color then stops being
  // pickable, but the one in flight must stay the button screen-reader focus is on.
  it('keeps the color in flight a busy button when its climb goes away mid-pick', () => {
    const { getByText } = render(
      <QuantumBleControlSheet {...props} rows={rows.map((row) => ({ ...row, canPick: false }))} busyAction={0} />,
    );
    const inFlight = getByText(GREEN_ROW);
    expect(inFlight.tagName).toBe('BUTTON');
    expect(inFlight.getAttribute('aria-busy')).toBe('true');
    expect(inFlight.getAttribute('aria-disabled')).toBe('true');
    expect(getByText(ACTIVE_ROW).tagName).toBe('DIV');
    fireEvent.click(inFlight);
    expect(props.onLayerPress).not.toHaveBeenCalled();
  });

  // A pick buzzes once, with its outcome (the host's success or error haptic).
  it('leaves the press haptic off the color rows and on the other rows', () => {
    const { getByText } = render(<QuantumBleControlSheet {...props} />);
    expect(getByText(GREEN_ROW).getAttribute('data-haptic')).toBe('false');
    expect(getByText('lightControl.quantum.removeColor').getAttribute('data-haptic')).toBeNull();
    expect(getByText('lightControl.disconnect').getAttribute('data-haptic')).toBeNull();
  });

  it('lets long reasons wrap', () => {
    const { getByText } = render(<QuantumBleControlSheet {...props} />);
    expect(getByText(GREEN_ROW).getAttribute('data-wrap')).toBe('true');
  });

  // Rows stay the same buttons while an action runs, so screen-reader focus
  // stays on them; they report disabled, the running one busy, and ignore taps.
  it.each([
    ['a pick', 0, GREEN_ROW],
    ['a removal', ownedRemoval.controllerUserUuid, 'lightControl.quantum.removeColor'],
    ['the roster refresh on open', 'refresh', null],
  ] as const)('keeps every row a disabled button during %s', (_action, busyAction, busyRow) => {
    const { getByText } = render(<QuantumBleControlSheet {...props} busyAction={busyAction} />);
    const pressable = [GREEN_ROW, ACTIVE_ROW, 'lightControl.quantum.removeColor', 'lightControl.disconnect'];
    for (const title of pressable) {
      const row = getByText(title);
      expect(row.tagName).toBe('BUTTON');
      expect(row.getAttribute('aria-disabled')).toBe('true');
      expect(row.getAttribute('aria-busy')).toBe(title === busyRow ? 'true' : null);
      fireEvent.click(row);
    }
    expect(props.onLayerPress).not.toHaveBeenCalled();
    expect(props.onRemove).not.toHaveBeenCalled();
    expect(props.onDisconnect).not.toHaveBeenCalled();
  });

  it('shows the failed action’s message above the colors', () => {
    const { getByRole, getByText } = render(
      <QuantumBleControlSheet {...props} actionError="lightControl.quantum.noClimb" />,
    );
    const error = getByRole('alert');
    expect(error.textContent).toBe('lightControl.quantum.noClimb');
    expect(error.compareDocumentPosition(getByText(GREEN_ROW)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no error line without a failure', () => {
    const { queryByRole } = render(<QuantumBleControlSheet {...props} />);
    expect(queryByRole('alert')).toBeNull();
  });
});
