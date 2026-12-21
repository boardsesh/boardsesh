// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { STORY_GYM_COMPS } from '../../../dev/fixtures/comps';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  View: ({ children, style }: Children & { style?: { gap?: number } }) =>
    createElement('div', { 'data-gap': style?.gap }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#666' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Children) => createElement('ul', null, children),
}));
vi.mock('../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  ShelfSection: ({
    children,
    title,
    action,
  }: Children & { title: string; action?: { label: string; onPress: () => void } }) =>
    createElement(
      'section',
      { 'aria-label': title },
      action ? createElement('button', { type: 'button', onClick: action.onPress }, action.label) : null,
      children,
    ),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, actions }: { title: string; actions?: ReactNode }) =>
    createElement('div', null, title, actions),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, label),
}));
vi.mock('../../comp-setup/CompStatusPill', () => ({
  CompStatusPill: ({ status }: { status: string }) => createElement('span', null, `status.${status}`),
}));
vi.mock('../../comp-climber/GymCompLeadUpCard', () => ({
  GymCompLeadUpCard: ({ comp, onJoin }: { comp: { name: string }; onJoin: (comp: unknown) => void }) =>
    createElement('button', { type: 'button', onClick: () => onJoin(comp), 'data-testid': 'lead-up-card' }, comp.name),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress, testID }: { title: string; onPress?: () => void; testID: string }) =>
    onPress
      ? createElement('button', { type: 'button', onClick: onPress, 'data-testid': testID }, title)
      : createElement('div', { 'data-testid': testID }, title),
}));

import { GymCompsSectionView, type GymCompsSectionViewProps } from '../GymCompsSectionView';

function renderSection(overrides: Partial<GymCompsSectionViewProps> = {}) {
  const props: GymCompsSectionViewProps = {
    comps: STORY_GYM_COMPS,
    state: 'ready',
    canCreate: false,
    onOpenComp: vi.fn(),
    onNewComp: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<GymCompsSectionView {...props} />) };
}

afterEach(cleanup);

describe('GymCompsSectionView', () => {
  it('draws nothing for a climber while the list loads, fails or is empty', () => {
    for (const state of ['loading', 'error'] as const) {
      const { container, unmount } = renderSection({ state });
      expect(container.innerHTML).toBe('');
      unmount();
    }
    const { container } = renderSection({ comps: [] });
    expect(container.innerHTML).toBe('');
  });

  it('lists comps for a climber with no New comp, and opens every one', () => {
    const { props } = renderSection();
    expect(screen.queryByText('section.newComp')).toBeNull();
    fireEvent.click(screen.getByText('Friday night ladder'));
    expect(props.onOpenComp).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'story-comp-live' }));
    fireEvent.click(screen.getByText('Winter ladder'));
    expect(props.onOpenComp).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'story-comp-winter-ladder' }));
  });

  it('draws the lead-up comp as a card with I am in, and leaves it out of the list', () => {
    const [live] = STORY_GYM_COMPS;
    const onJoin = vi.fn();
    const leadUp = {
      compUuid: live.uuid,
      gymUuid: 'story-gym-klimmuur',
      boardUuid: live.boardUuid,
      name: live.name,
      stage: 'week' as const,
      startsAt: live.startsAt ?? null,
    };
    renderSection({ leadUp: { comp: live, leadUp, onJoin } });
    expect(screen.queryByTestId(`gym-page-comp-${live.uuid}`)).toBeNull();
    fireEvent.click(screen.getByTestId('lead-up-card'));
    expect(onJoin).toHaveBeenCalledWith(expect.objectContaining({ uuid: live.uuid }));
    expect(screen.getByTestId('gym-page-comp-story-comp-winter-ladder')).toBeTruthy();
    // Two cards: the gym page's gap between cards keeps them apart.
    expect(screen.getByTestId('lead-up-card').parentElement?.getAttribute('data-gap')).toBe('28');
  });

  it('gives staff New comp and opens every comp', () => {
    const { props } = renderSection({ canCreate: true });
    fireEvent.click(screen.getByRole('button', { name: 'section.newComp' }));
    expect(props.onNewComp).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Friday night ladder'));
    expect(props.onOpenComp).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'story-comp-live' }));
  });

  it('tells staff when there are no comps, and offers Reload when the list fails', () => {
    renderSection({ canCreate: true, comps: [] });
    expect(screen.getByText('section.staffEmpty')).toBeTruthy();
    cleanup();
    const { props } = renderSection({ canCreate: true, comps: [], state: 'error' });
    fireEvent.click(screen.getByRole('button', { name: 'section.reload' }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('waits for the list before drawing the staff shelf', () => {
    const { container } = renderSection({ canCreate: true, state: 'loading' });
    expect(container.innerHTML).toBe('');
  });
});
