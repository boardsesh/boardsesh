// @vitest-environment jsdom
// Points on another climber's profile (#8409): the shelf row and its
// accessibility label, the rung over the points at large text (shelf and
// compare sheet), nothing for a null standing or a rung under 1, the
// compare sheet's "You" row (on a rung, below the first, left out), the You
// row opening Your points only once the sheet has closed, and How points work
// drawn the same in both sheets now that its body is shared.
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

const i18n = vi.hoisted(() => ({ t: (key: string, _options?: Record<string, unknown>): string => key }));
const windowSize = vi.hoisted(() => ({ fontScale: 1 }));
const sheet = vi.hoisted(() => ({ onFullyDismissed: undefined as (() => void) | undefined }));

vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel }: Props) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => windowSize,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: i18n.t, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../../art-slot', () => ({ ART_SLOTS: { compact: { width: 36, height: 44 } } }));
vi.mock('../../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfHeader: ({ title, caption, action }: { title: string; caption?: string; action?: unknown }) =>
    createElement(
      'header',
      null,
      createElement('h2', null, title),
      caption ? createElement('p', { 'data-testid': 'shelf-caption' }, caption) : null,
      action ? createElement('button', { 'data-testid': 'see-all' }) : null,
    ),
}));
vi.mock('../../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children, testID }: Props) => createElement('section', { 'data-testid': testID }, children),
  insetGroupedRowStyles: { row: {}, text: {} },
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: ({ children, testID, accessibilityLabel, onPress }: Props & { onPress?: () => void }) =>
    createElement(
      'button',
      { 'data-testid': testID, 'aria-label': accessibilityLabel as string, onClick: onPress },
      children,
    ),
}));
vi.mock('../../../Text', () => ({ Text: ({ children }: Props) => createElement('p', null, children) }));
vi.mock('../../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../../Avatar', () => ({
  Avatar: ({ name, size }: { name: string; size: number }) =>
    createElement('img', { 'data-testid': 'avatar', alt: name, 'data-size': size }),
}));
vi.mock('../../../ModalSheet', () => ({
  ModalSheet: ({
    visible,
    children,
    header,
    onFullyDismissed,
  }: Props & { visible: boolean; header?: ReactNode; onFullyDismissed?: () => void }) => {
    sheet.onFullyDismissed = onFullyDismissed;
    return visible ? createElement('div', { 'data-testid': 'modal-sheet' }, header, children) : null;
  },
}));
vi.mock('../../../SheetTopBar', () => ({
  SheetTopBar: ({ title, trailing }: { title: string; trailing: { label: string; onPress: () => void } }) =>
    createElement(
      'nav',
      null,
      createElement('h1', null, title),
      createElement('button', { 'data-testid': 'sheet-done', onClick: trailing.onPress }, trailing.label),
    ),
}));
vi.mock('../../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: [] }));

import { HowPointsWorkSheet } from '../../../contributions/HowPointsWorkSheet';
import type { CompareViewer, PublicContributionStanding } from '../public-points-model';
import { PublicPointsCompareSheet } from '../PublicPointsCompareSheet';
import { PublicPointsSection } from '../PublicPointsSection';
import { PublicPointsShelf } from '../PublicPointsShelf';

const PRIYA_STANDING: PublicContributionStanding = { rung: 6, lifetimePoints: 1240 };
const PRIYA = { name: 'Priya', avatarName: 'Priya Raman' };
const SAM: CompareViewer = { name: 'Sam Okafor', standing: { rung: 4, lifetimePoints: 260 } };
const NEWCOMER: CompareViewer = { name: 'Sam Okafor', standing: { rung: null, lifetimePoints: 12 } };
const noop = () => {};

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    ns: ['contributions'],
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  i18n.t = (key, options) => instance.t(key, options);
});

afterEach(() => {
  cleanup();
  sheet.onFullyDismissed = undefined;
  windowSize.fontScale = 1;
});

function renderSheet(viewer: CompareViewer | null, onOpenYourPoints = noop) {
  return render(
    <PublicPointsCompareSheet
      visible
      onClose={noop}
      owner={PRIYA}
      standing={PRIYA_STANDING}
      viewer={viewer}
      onOpenYourPoints={onOpenYourPoints}
    />,
  );
}

describe('PublicPointsShelf', () => {
  it('draws "Points" with no caption or See all, and one row read as one element', () => {
    render(<PublicPointsShelf standing={PRIYA_STANDING} onOpen={noop} />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Points');
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
    expect(screen.queryByTestId('see-all')).toBeNull();
    const row = screen.getByTestId('public-points-row');
    expect(row.getAttribute('aria-label')).toBe('Rung 6, 1,240 points. Shows how you compare.');
    expect(row.textContent).toBe('Rung 61,240 points');
  });

  it('puts the rung over the points from the stacking text size', () => {
    const { rerender } = render(<PublicPointsShelf standing={PRIYA_STANDING} onOpen={noop} />);
    expect(screen.queryByTestId('public-points-stack')).toBeNull();
    windowSize.fontScale = 1.3;
    rerender(<PublicPointsShelf standing={{ ...PRIYA_STANDING }} onOpen={noop} />);
    expect(screen.getByTestId('public-points-stack').textContent).toBe('Rung 61,240 points');
  });

  it('draws nothing for a null standing or a rung under 1', () => {
    const { container, rerender } = render(<PublicPointsShelf standing={null} onOpen={noop} />);
    expect(container.innerHTML).toBe('');
    rerender(<PublicPointsShelf standing={{ rung: 0, lifetimePoints: 12 }} onOpen={noop} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('PublicPointsSection', () => {
  it('draws nothing, sheet included, for a null standing', () => {
    const { container } = render(
      <PublicPointsSection standing={null} owner={PRIYA} viewer={SAM} onOpenYourPoints={noop} initialSheetOpen />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('opens the compare sheet from the row, and closes it with Done', () => {
    render(<PublicPointsSection standing={PRIYA_STANDING} owner={PRIYA} viewer={SAM} onOpenYourPoints={noop} />);
    expect(screen.queryByTestId('modal-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('public-points-row'));
    expect(screen.getByTestId('public-points-sheet')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sheet-done'));
    expect(screen.queryByTestId('modal-sheet')).toBeNull();
  });

  it('opens Your points from the You row only once the sheet has closed', () => {
    const openYourPoints = vi.fn();
    render(
      <PublicPointsSection
        standing={PRIYA_STANDING}
        owner={PRIYA}
        viewer={SAM}
        onOpenYourPoints={openYourPoints}
        initialSheetOpen
      />,
    );
    fireEvent.click(screen.getByTestId('public-points-you'));
    expect(screen.queryByTestId('modal-sheet')).toBeNull();
    expect(openYourPoints).not.toHaveBeenCalled();
    act(() => sheet.onFullyDismissed?.());
    expect(openYourPoints).toHaveBeenCalledTimes(1);
    // A later close with Done opens nothing.
    act(() => sheet.onFullyDismissed?.());
    expect(openYourPoints).toHaveBeenCalledTimes(1);
  });
});

describe('PublicPointsCompareSheet', () => {
  it('heads with their rung and points, then their row and yours with a chevron', () => {
    renderSheet(SAM);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Points');
    const sheetText = screen.getByTestId('public-points-sheet').textContent ?? '';
    expect(sheetText).toContain('Rung 6');
    expect(sheetText).toContain('Priya has 1,240 points from every board.');
    const owner = screen.getByTestId('public-points-owner');
    expect(owner.getAttribute('aria-label')).toBe('Priya, Rung 6, 1,240 points');
    expect(owner.textContent).toBe('PriyaRung 61,240');
    expect(owner.querySelector('i')).toBeNull();
    const you = screen.getByTestId('public-points-you');
    expect(you.getAttribute('aria-label')).toBe('You, Rung 4, 260 points. Opens your points.');
    expect(you.textContent).toBe('YouRung 4260');
    expect(you.querySelector('i')?.getAttribute('data-icon')).toBe('chevron.right');
    expect([...screen.getAllByTestId('avatar')].map((avatar) => avatar.getAttribute('alt'))).toEqual([
      'Priya Raman',
      'Sam Okafor',
    ]);
    expect(screen.getAllByTestId('avatar')[0]?.getAttribute('data-size')).toBe('28');
  });

  it('reads "First rung at 25 points" for a viewer below it', () => {
    renderSheet(NEWCOMER);
    const you = screen.getByTestId('public-points-you');
    expect(you.textContent).toBe('YouFirst rung at 25 points12');
    expect(you.getAttribute('aria-label')).toBe('You, 12 points, first rung at 25 points. Opens your points.');
  });

  it('puts the points of each row under the rung from the stacking text size', () => {
    windowSize.fontScale = 1.3;
    renderSheet(SAM);
    const stacks = screen.getAllByTestId('public-points-row-stack');
    expect(stacks.map((stack) => stack.textContent)).toEqual(['PriyaRung 61,240', 'YouRung 4260']);
    expect(screen.getByTestId('public-points-you').querySelector('i')?.getAttribute('data-icon')).toBe('chevron.right');
  });

  it('keeps the points trailing below the stacking text size', () => {
    renderSheet(SAM);
    expect(screen.queryByTestId('public-points-row-stack')).toBeNull();
  });

  it('leaves the You row out with no viewer', () => {
    renderSheet(null);
    expect(screen.getByTestId('public-points-owner')).toBeTruthy();
    expect(screen.queryByTestId('public-points-you')).toBeNull();
  });

  it('draws How points work exactly as the How points work sheet does', () => {
    renderSheet(SAM);
    const inCompare = screen.getByTestId('how-points-work').textContent;
    cleanup();
    render(<HowPointsWorkSheet visible onClose={noop} />);
    const inExplainer = screen.getByTestId('how-points-work').textContent;
    expect(inCompare).toBe(inExplainer);
    for (const heading of ['Climbing', 'Setting', 'Help', 'Invites', 'Weekly limits', "What doesn't count", 'Rungs']) {
      expect(inExplainer).toContain(heading);
    }
  });
});
