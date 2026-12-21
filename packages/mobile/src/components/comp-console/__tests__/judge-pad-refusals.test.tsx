// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { PadRefusal } from '../../../lib/comps/comp-pad-refusals';

type Children = { children?: ReactNode };

const announce = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  AccessibilityInfo: { announceForAccessibility: announce },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}(${Object.values(options).join('|')})` : key,
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { warning: 'orange' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12 }, borderRadius: { lg: 12 } }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    onPress,
    accessibilityLabel,
  }: {
    title: string;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel }, title),
}));

import { RefusalNotices } from '../JudgePadRefusals';

const MIA_SENT: PadRefusal = {
  id: 'tap-8',
  kind: 'top',
  entrantUuid: 'mia',
  name: 'Mia',
  runningOrder: 2,
  reason: 'already_topped',
};
const SAM_UNDO: PadRefusal = {
  id: 'tap-9',
  kind: 'void',
  entrantUuid: 'sam',
  name: 'Sam',
  runningOrder: 1,
  reason: 'unknown_target',
};

beforeEach(() => announce.mockClear());
afterEach(cleanup);

describe('RefusalNotices', () => {
  it('shows one line per refused tap, and Dismiss names that tap', () => {
    const onDismiss = vi.fn();
    render(createElement(RefusalNotices, { refusals: [SAM_UNDO, MIA_SENT], onDismiss }));

    expect(screen.getByText('pad.refusal.void(Sam|pad.reason.unknown_target)')).toBeTruthy();
    expect(screen.getByText('pad.refusal.top(Mia|pad.reason.already_topped)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('pad.refusalDismissLabel(pad.refusal.top(Mia|pad.reason.already_topped))'));
    expect(onDismiss).toHaveBeenCalledWith('tap-8');
  });

  it('reads each new refusal out once, and never an old one again', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(createElement(RefusalNotices, { refusals: [MIA_SENT], onDismiss }));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('pad.refusal.top(Mia|pad.reason.already_topped)');

    rerender(createElement(RefusalNotices, { refusals: [MIA_SENT], onDismiss }));
    expect(announce).toHaveBeenCalledTimes(1);

    rerender(createElement(RefusalNotices, { refusals: [SAM_UNDO, MIA_SENT], onDismiss }));
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('pad.refusal.void(Sam|pad.reason.unknown_target)');
  });

  it('shows nothing with no refusals', () => {
    render(createElement(RefusalNotices, { refusals: [], onDismiss: vi.fn() }));
    expect(screen.queryByTestId('judge-pad-refusals')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });
});
