// @vitest-environment jsdom
//
// The Filters sheet over the full-screen map (verdict §3): every count it shows
// is the shared `facetCounts` over the gyms in view, the setup section shows
// only with one type picked, and MoonBoard says why it has none.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { facetCounts, type FinderBoard, type FinderGym, type GymFinderFilter } from '@boardsesh/gym-finder';
import type { GymFinderFilterActions } from '../use-gym-finder-filter';

type Children = { children?: ReactNode };

// The real counts, watched: a closed sheet must not work them out at all.
vi.mock('@boardsesh/gym-finder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/gym-finder')>();
  return { ...actual, facetCounts: vi.fn(actual.facetCounts) };
});

// A view keeps its background, so a test can see what a row sits on.
function backgroundOf(style: unknown): string | undefined {
  const layers: unknown[] = Array.isArray(style) ? style : [style];
  const painted = layers.find(
    (layer): layer is { backgroundColor: string } =>
      typeof layer === 'object' && layer !== null && 'backgroundColor' in layer,
  );
  return painted?.backgroundColor;
}

vi.mock('react-native', () => ({
  View: ({ children, testID, style }: Children & { testID?: string; style?: unknown }) =>
    createElement('div', { 'data-testid': testID, 'data-background': backgroundOf(style) }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ children, header, visible }: Children & { header?: ReactNode; visible: boolean }) =>
    visible ? createElement('div', null, header, children) : null,
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('p', null, children) }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Children & { onPress: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID, type: 'button' }, children),
}));
vi.mock('../../search/PinToggle', () => ({
  PinToggle: ({ pinned, label, onToggle }: { pinned: boolean; label: string; onToggle: () => void }) =>
    createElement('button', {
      onClick: onToggle,
      'aria-label': `pin ${label}`,
      'aria-pressed': pinned,
      type: 'button',
    }),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({ label, description, value }: { label: string; description?: string; value: boolean }) =>
    createElement('label', { 'data-on': value }, `${label}|${description ?? ''}`),
}));
vi.mock('../../filter-sheet/FilterSheetSection', () => ({
  FilterSheetSection: ({ title, children }: Children & { title: string }) =>
    createElement('section', { 'aria-label': title }, children),
}));
// Quantum's launch flag is off, as it was on the device (a08b).
vi.mock('../../../hooks/use-board-visibility', () => ({
  useIsBoardTypeVisible: () => (boardType: string) => boardType !== 'quantum',
}));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: ['50%', '90%'] }));
vi.mock('../../../theme/tokens', () => ({ borderRadius: { lg: 12 }, spacing: { 2: 8, 3: 12, 4: 16, 6: 24 } }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { separator: '#ccc', secondaryGroupedBackground: 'grouped-card' },
    brandColors: { primary: '#6D28D9' },
  }),
}));

const { GymFinderFiltersSheet } = await import('../GymFinderFiltersSheet');

const kilter = (layoutId: number | null, confirmed: boolean): FinderBoard => ({
  boardType: 'kilter',
  src: confirmed ? 'k' : 'd',
  confirmed,
  layoutId,
  sizeId: confirmed ? 10 : null,
  angleState: null,
  fixedAngle: null,
});
const tension: FinderBoard = {
  boardType: 'tension',
  src: 'a',
  confirmed: true,
  layoutId: 10,
  sizeId: 6,
  angleState: 'adjustable',
  fixedAngle: null,
};
const moon: FinderBoard = { ...tension, boardType: 'moonboard', src: 'm', confirmed: false, angleState: null };

function gym(slug: string, boards: FinderBoard[], homeWall = false): FinderGym {
  return {
    slug,
    name: slug,
    lat: 51.5,
    lng: -0.1,
    countryCode: 'GB',
    locality: null,
    runByGym: false,
    homeWall,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards,
    boardTypes: [...new Set(boards.map((board) => board.boardType))],
    origin: 'snapshot',
  };
}

const IN_VIEW = [
  gym('a', [kilter(1, true), tension]),
  gym('b', [kilter(1, true)]),
  gym('c', [kilter(null, false)]),
  gym('d', [tension, moon]),
  gym('e', [moon]),
  gym('garage', [kilter(1, true)], true),
];

/** Copy as "key{params}", so the test pins which line and which numbers rendered. */
const copy = {
  render: (ref: { key: string; params?: Record<string, unknown> }) =>
    ref.params ? `${ref.key}${JSON.stringify(ref.params)}` : ref.key,
  renderLine: () => '',
  locale: 'en-US',
};
const actions: GymFinderFilterActions = {
  toggleBoardType: vi.fn(),
  toggleLayout: vi.fn(),
  toggleSize: vi.fn(),
  toggleAngle: vi.fn(),
  setIncludeUnconfirmed: vi.fn(),
  setMultiBoardType: vi.fn(),
  setShowHomeWalls: vi.fn(),
  reset: vi.fn(),
};

function renderSheet(filter: GymFinderFilter, visible = true) {
  return render(
    createElement(GymFinderFiltersSheet, {
      visible,
      onClose: vi.fn(),
      filter,
      actions,
      gymsInView: IN_VIEW,
      pinned: ['kilter', 'tension', 'moonboard'],
      onTogglePin: vi.fn(),
      copy,
    }),
  );
}

const rowCount = (testID: string) => screen.getByTestId(testID).textContent?.replace(/\D+/g, ' ').trim();

afterEach(cleanup);

describe('GymFinderFiltersSheet', () => {
  it('counts each board type as facetCounts does, gyms only', () => {
    renderSheet({});
    const counts = facetCounts(IN_VIEW, {});
    for (const { boardType, count } of counts.boardTypes.filter((row) => row.boardType !== 'quantum')) {
      expect(rowCount(`gym-finder-filter-${boardType}`)).toBe(String(count));
    }
    expect(screen.getByText(`filters.subtitle{"count":${counts.matched}}`)).toBeTruthy();
    // No setup section without exactly one type.
    expect(screen.queryByText(/filters\.confirmedCaption/)).toBeNull();
  });

  it('sets the board rows on an opaque grouped card, so nothing behind the sheet reads through', () => {
    renderSheet({ boardTypes: ['kilter'] });
    const card = screen.getByTestId('gym-finder-filters-boards');
    expect(card.getAttribute('data-background')).toBe('grouped-card');
    expect(card.contains(screen.getByTestId('gym-finder-filter-kilter'))).toBe(true);
  });

  it('lists no board type whose launch flag is off', () => {
    renderSheet({});
    expect(screen.getByTestId('gym-finder-filter-kilter')).toBeTruthy();
    expect(screen.queryByTestId('gym-finder-filter-quantum')).toBeNull();
  });

  it('shows the setup counts and the confirmed caption for one type', () => {
    renderSheet({ boardTypes: ['kilter'] });
    const setup = facetCounts(IN_VIEW, { boardTypes: ['kilter'] }).setup;
    if (setup?.kind !== 'counts') {
      throw new Error('expected setup counts');
    }
    expect(
      screen.getByText(
        `filters.confirmedCaption{"confirmed":${setup.confirmedGyms},"total":${setup.totalGyms},"brand":"Kilter"}`,
      ),
    ).toBeTruthy();
    expect(setup.confirmedGyms).toBe(2);
    expect(setup.totalGyms).toBe(3);
    expect(screen.getByText(/filters\.includeUnconfirmed/)).toBeTruthy();
    for (const layout of setup.layouts.filter((option) => option.count > 0)) {
      expect(screen.getByText(layout.label)).toBeTruthy();
    }
  });

  it('says MoonBoard lists no setup, with no setup section', () => {
    renderSheet({ boardTypes: ['moonboard'] });
    expect(screen.getByText('filters.moonboardNotice')).toBeTruthy();
    expect(screen.queryByText(/filters\.confirmedCaption/)).toBeNull();
  });

  it('counts what the More switches would show, and toggles a type and its pin', () => {
    const onTogglePin = vi.fn();
    render(
      createElement(GymFinderFiltersSheet, {
        visible: true,
        onClose: vi.fn(),
        filter: {},
        actions,
        gymsInView: IN_VIEW,
        pinned: ['kilter'],
        onTogglePin,
        copy,
      }),
    );
    const counts = facetCounts(IN_VIEW, {});
    expect(screen.getByText(`filters.multiBoardType|filters.subtitle{"count":${counts.multiBoardType}}`)).toBeTruthy();
    expect(screen.getByText(`filters.showHomeWalls|filters.homeWallCount{"count":${counts.homeWalls}}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('gym-finder-filter-tension'));
    expect(actions.toggleBoardType).toHaveBeenCalledWith('tension');
    fireEvent.click(screen.getByLabelText('pin Tension'));
    expect(onTogglePin).toHaveBeenCalledWith('tension');
  });

  it('works nothing out while closed', () => {
    vi.mocked(facetCounts).mockClear();
    const { container } = renderSheet({}, false);
    expect(container.textContent).toBe('');
    expect(facetCounts).not.toHaveBeenCalled();
  });
});
