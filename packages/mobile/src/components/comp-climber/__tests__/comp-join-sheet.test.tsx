// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { STORY_COMP_UPCOMING } from '../../../dev/fixtures/comp-live';

type Children = { children?: ReactNode };
type BarAction = { label: string; onPress: () => void; disabled?: boolean; testID?: string };

vi.mock('react-native', () => ({
  View: ({ children, testID, style }: Children & { testID?: string; style?: unknown }) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(style ?? null) }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../theme/tokens', () => ({
  // spacing[n] is n × 4 points, as the real scale is up to spacing[6].
  spacing: new Proxy({}, { get: (_target, key) => Number(String(key)) * 4 }),
  borderRadius: new Proxy({}, { get: () => 8 }),
}));
vi.mock('../../sheet-snap-points', () => ({
  MEDIUM_SNAP_POINTS: ['50%'],
  MEDIUM_LARGE_SNAP_POINTS: ['50%', '90%'],
  LARGE_SNAP_POINTS: ['90%'],
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { label: '#fff', secondaryLabel: '#999', error: '#f00', separator: '#333' } }),
}));
vi.mock('../../../hooks/use-typography-styles', () => ({ useTypographyStyles: () => ({ input: {} }) }));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({
    children,
    header,
    visible,
    snapPoints,
  }: Children & { header: ReactNode; visible: boolean; snapPoints: string[] }) =>
    visible
      ? createElement('div', { 'data-testid': 'sheet', 'data-snap-points': snapPoints.join(',') }, header, children)
      : null,
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing, error }: { leading: BarAction; trailing: BarAction; error: string | null }) =>
    createElement(
      'div',
      null,
      createElement('button', { type: 'button', onClick: leading.onPress }, leading.label),
      createElement(
        'button',
        { type: 'button', onClick: trailing.onPress, disabled: trailing.disabled, 'data-testid': trailing.testID },
        trailing.label,
      ),
      error ? createElement('p', { role: 'alert' }, error) : null,
    ),
}));
vi.mock('../../AccessibleBottomSheetTextInput', () => ({
  AccessibleBottomSheetTextInput: ({
    value,
    onChangeText,
    onSubmitEditing,
    testID,
  }: {
    value: string;
    onChangeText: (next: string) => void;
    onSubmitEditing?: () => void;
    testID: string;
  }) =>
    createElement('input', {
      value,
      'data-testid': testID,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      // The keyboard's return key.
      onKeyDown: (event: { key: string }) => (event.key === 'Enter' ? onSubmitEditing?.() : undefined),
    }),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (next: boolean) => void;
  }) =>
    createElement('input', {
      type: 'checkbox',
      'aria-label': label,
      checked: value,
      onChange: () => onValueChange(!value),
    }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: Children & { testID?: string }) =>
    createElement('span', { 'data-testid': testID }, children),
}));
vi.mock('../../comp-setup/CompFormParts', () => ({
  CompGroup: ({ children }: Children) => createElement('div', null, children),
  CompMenuRow: ({ label, value, testID }: { label: string; value: string; testID: string }) =>
    createElement('div', { 'data-testid': testID }, `${label}: ${value}`),
}));

import { CompJoinSheet, type CompJoinSheetProps } from '../CompJoinSheet';

const categories = STORY_COMP_UPCOMING.comp.categories;

function renderSheet(overrides: Partial<CompJoinSheetProps> = {}) {
  const props: CompJoinSheetProps = {
    visible: true,
    onClose: vi.fn(),
    categories,
    initialScreenName: 'Ana Petrović',
    onJoin: vi.fn(),
    joining: false,
    error: null,
    ...overrides,
  };
  return { props, ...render(<CompJoinSheet {...props} />) };
}

afterEach(cleanup);

describe('CompJoinSheet', () => {
  it('opens large, so the consent line and both name rows show without scrolling', () => {
    renderSheet();
    // 90% of a 667pt iPhone SE holds the whole form; medium cut the name-on-screens row.
    expect(screen.getByTestId('sheet').getAttribute('data-snap-points')).toBe('90%');
    // The first group starts the standard 16pt under the top bar's divider.
    expect(JSON.parse(screen.getByTestId('comp-join-sheet').getAttribute('data-style') ?? '{}')).toMatchObject({
      paddingTop: 16,
    });
  });

  it('says what joining means: judges log the climbs and they land in the logbook', () => {
    renderSheet();
    expect(screen.getByTestId('comp-join-consent').textContent).toBe('climber.join.consent');
  });

  it('joins the first category and division with the trimmed name and the name consent', () => {
    const { props } = renderSheet({ initialScreenName: '  Ana  ' });
    fireEvent.click(screen.getByLabelText('climber.join.showName'));
    fireEvent.click(screen.getByTestId('comp-join-submit'));
    expect(props.onJoin).toHaveBeenCalledWith({
      categoryUuid: categories[0].uuid,
      divisionUuid: 'story-division-open',
      screenName: 'Ana',
      nameConsent: false,
    });
  });

  it('holds Join until the name fits in 16 characters', () => {
    const { props } = renderSheet({ initialScreenName: '' });
    expect(screen.getByText('climber.join.nameEmpty')).toBeTruthy();
    expect(screen.getByTestId('comp-join-submit')).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByTestId('comp-join-name'), { target: { value: 'A name far too long' } });
    expect(screen.getByText('climber.join.nameTooLong')).toBeTruthy();
    expect(screen.getByText('19/16')).toBeTruthy();
    fireEvent.click(screen.getByTestId('comp-join-submit'));
    expect(props.onJoin).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('comp-join-name'), { target: { value: 'Ana P' } });
    expect(screen.getByText('5/16')).toBeTruthy();
    expect(screen.getByTestId('comp-join-submit')).toHaveProperty('disabled', false);
  });

  it('shows the failure in the top bar and never joins twice while one is in flight', () => {
    const { props } = renderSheet({ joining: true, error: 'climber.errors.closed' });
    expect(screen.getByRole('alert').textContent).toBe('climber.errors.closed');
    fireEvent.click(screen.getByTestId('comp-join-submit'));
    expect(props.onJoin).not.toHaveBeenCalled();
  });

  it('joins from the return key, but not while a join is out or the name does not fit', () => {
    const { props, rerender } = renderSheet({ joining: true });
    const name = () => screen.getByTestId('comp-join-name');
    fireEvent.keyDown(name(), { key: 'Enter' });
    expect(props.onJoin).not.toHaveBeenCalled();
    rerender(<CompJoinSheet {...props} joining={false} />);
    fireEvent.change(name(), { target: { value: 'A name far too long' } });
    fireEvent.keyDown(name(), { key: 'Enter' });
    expect(props.onJoin).not.toHaveBeenCalled();
    fireEvent.change(name(), { target: { value: 'Ana' } });
    fireEvent.keyDown(name(), { key: 'Enter' });
    expect(props.onJoin).toHaveBeenCalledTimes(1);
  });

  it('says so when no category takes entries', () => {
    renderSheet({ categories: [] });
    expect(screen.getByText('climber.join.noOpenCategory')).toBeTruthy();
    expect(screen.queryByTestId('comp-join-consent')).toBeNull();
  });
});
