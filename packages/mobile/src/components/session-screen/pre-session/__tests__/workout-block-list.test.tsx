// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, useState, type ReactNode, type Ref } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FOUR_BY_FOUR_OPTIONS,
  DEFAULT_LADDER_OPTIONS,
  DEFAULT_PYRAMID_OPTIONS,
  DEFAULT_VOLUME_OPTIONS,
  type GeneratorOptions,
} from '@boardsesh/playlist-generator';
import {
  DEFAULT_WORKOUT_FILTERS,
  NO_WORKOUT,
  type GeneratorSelection,
  type WorkoutBlock,
  type WorkoutFilters,
} from '../workout-blocks';

const uuids = vi.hoisted(() => {
  let counter = 0;
  return { next: () => `uuid-${++counter}` };
});
// Each card's onLayout and ⋯ menu, keyed by the card's testID / the menu's label.
const layouts = vi.hoisted(() => ({ byTestId: new Map<string, () => void>() }));
const menus = vi.hoisted(() => ({
  byLabel: new Map<string, { labels: string[]; onSelectIndex: (index: number) => void }>(),
}));
const segments = vi.hoisted(() => ({ byLabel: new Map<string, (key: string) => void>() }));
// Every grade rail drawn, in render order: what it marks and how to pick on it.
type RailProps = {
  selectedDifficultyId: number | null;
  consensusDifficultyId?: number | null;
  onSelect: (id?: number) => void;
};
const rails = vi.hoisted(() => ({ drawn: [] as RailProps[] }));

vi.mock('expo-crypto', () => ({ randomUUID: () => uuids.next() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, string | number>) => {
      if (key === 'mobile.session.preGeneratorOptionAccessibilityLabel' && options) {
        return `${options.group}, ${options.value}`;
      }
      if (key === 'mobile.session.preGeneratorBlockTitle' && options) {
        return `Block ${options.position}`;
      }
      if (key === 'mobile.session.preGeneratorBlockHeaderAccessibilityLabel' && options) {
        return `Block ${options.position}: ${options.type}`;
      }
      return options ? `${key}(${Object.values(options).join(',')})` : key;
    },
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({
    children,
    testID,
    onLayout,
    ref,
  }: {
    children?: ReactNode;
    testID?: string;
    onLayout?: () => void;
    ref?: Ref<HTMLDivElement>;
  }) => {
    if (testID && onLayout) {
      layouts.byTestId.set(testID, onLayout);
    }
    return createElement('div', { 'data-testid': testID, ref }, children);
  },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: ({
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
    children,
  }: {
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean };
    children?: ReactNode;
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        disabled,
        'aria-label': accessibilityLabel,
        'aria-expanded': accessibilityState?.expanded,
      },
      children,
    ),
}));
vi.mock('../../../AppMenu', () => ({
  AppMenu: ({
    accessibilityLabel,
    actions,
    onSelectIndex,
  }: {
    accessibilityLabel: string;
    actions: Array<{ label: string }>;
    onSelectIndex: (index: number) => void;
  }) => {
    menus.byLabel.set(accessibilityLabel, { labels: actions.map((action) => action.label), onSelectIndex });
    return null;
  },
}));
vi.mock('../../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
}));
vi.mock('../../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../SegmentedControl', () => ({
  SegmentedControl: ({
    accessibilityLabel,
    onSelect,
  }: {
    accessibilityLabel: string;
    onSelect: (key: string) => void;
  }) => {
    segments.byLabel.set(accessibilityLabel, onSelect);
    return null;
  },
}));
// Open, so a card's filter controls mount under its fields.
vi.mock('../../../CollapsibleSection', () => ({
  CollapsibleSection: ({ title, summary, children }: { title: string; summary?: string; children?: ReactNode }) =>
    createElement('div', { 'data-filters': title, 'data-summary': summary }, children),
}));
vi.mock('../../../StarRating', () => ({ StarRating: () => null }));
vi.mock('../../../SwitchRow', () => ({ SwitchRow: () => null }));
vi.mock('../../../SectionDisclosureChevron', () => ({ SectionDisclosureChevron: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../grade', () => ({
  GradeSingleSelectRail: (props: RailProps) => {
    rails.drawn.push(props);
    return null;
  },
}));
// The shared chip and steppers have their own coverage through the filters.
vi.mock('../generator-controls', () => ({
  Chip: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel?: string }) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }),
  GroupedSteppers: () => null,
  workoutStepperRows: () => [],
  generatorControlStyles: { chipRow: {}, groupedCard: {}, groupDivider: {} },
  getDefaultTargetGrade: () => 15,
  toRailGrades: () => [],
}));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGradeByDifficultyId: (difficultyId: number) => `V${difficultyId}` }),
}));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../../hooks/use-board-angle-options', () => ({ useBoardAngleOptions: () => [25, 40] }));
vi.mock('../../../../theme/tokens', () => ({ spacing: {} }));
// WorkoutBlockFilters reads sign-in for Skip what I've sent.
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, variant: 'liquidGlass', m3: {} }),
}));

import { WorkoutBlockList } from '../WorkoutBlockList';

const changes = vi.fn<(selection: GeneratorSelection) => void>();
const revealBlock = vi.fn();

const STRICT: WorkoutFilters = { ...DEFAULT_WORKOUT_FILTERS, climbBias: 'any', minAscents: 50 };
const workout = (id: string, options: GeneratorOptions, filters = DEFAULT_WORKOUT_FILTERS): WorkoutBlock => ({
  id,
  kind: 'workout',
  options,
  filters,
});
const warmUp = (id: string, filters = DEFAULT_WORKOUT_FILTERS): Extract<WorkoutBlock, { kind: 'warmUp' }> => ({
  id,
  kind: 'warmUp',
  warmUpType: 'standard',
  filters,
});
const pyramid = (id: string, targetGrade: number) => workout(id, { ...DEFAULT_PYRAMID_OPTIONS, targetGrade });

// Holds the selection like PreSessionView does, so taps re-render the list.
function Harness({
  initial,
  adjustableAngle = null,
}: {
  initial: GeneratorSelection;
  adjustableAngle?: number | null;
}) {
  const [selection, setSelection] = useState(initial);
  return createElement(WorkoutBlockList, {
    boardName: 'kilter',
    adjustableAngle,
    sizeFilters: { tall: false, wide: false },
    selection,
    onChange: (next: GeneratorSelection) => {
      changes(next);
      setSelection(next);
    },
    onRevealBlock: revealBlock,
  });
}

function renderList(blocks: WorkoutBlock[]) {
  return render(createElement(Harness, { initial: { ...NO_WORKOUT, blocks } }));
}

function lastSelection(): GeneratorSelection {
  const selection = changes.mock.calls.at(-1)?.[0];
  if (!selection) {
    throw new Error('expected a change');
  }
  return selection;
}

// Card headers are the only buttons that announce an expanded state.
function headers(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('button[aria-expanded]'));
}

function menu(position: number) {
  const entry = menus.byLabel.get(`mobile.session.preGeneratorBlockActionsAccessibilityLabel(${position})`);
  if (!entry) {
    throw new Error(`no menu for block ${position}`);
  }
  return entry;
}

function selectMenuAction(position: number, label: string) {
  const { labels, onSelectIndex } = menu(position);
  act(() => onSelectIndex(labels.indexOf(label)));
}

beforeEach(() => {
  changes.mockClear();
  revealBlock.mockClear();
  layouts.byTestId.clear();
  menus.byLabel.clear();
  segments.byLabel.clear();
  rails.drawn = [];
});

describe('WorkoutBlockList', () => {
  it('says there is no workout yet, then adds an open Volume block', () => {
    const screen = renderList([]);

    expect(screen.getByText('mobile.session.preGeneratorEmpty')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorAddBlock'));

    expect(lastSelection().blocks).toEqual([workout('uuid-1', { ...DEFAULT_VOLUME_OPTIONS, targetGrade: 15 })]);
    expect(screen.queryByText('mobile.session.preGeneratorEmpty')).toBeNull();
    expect(headers(screen.container).map((header) => header.getAttribute('aria-expanded'))).toEqual(['true']);
  });

  it('keeps one card open at a time without touching the selection', () => {
    const screen = renderList([pyramid('first', 20), pyramid('second', 18)]);

    // Screenshot mode's first block shows open.
    expect(headers(screen.container).map((header) => header.getAttribute('aria-expanded'))).toEqual(['true', 'false']);

    fireEvent.click(headers(screen.container)[1]);
    expect(headers(screen.container).map((header) => header.getAttribute('aria-expanded'))).toEqual(['false', 'true']);

    fireEvent.click(headers(screen.container)[1]);
    expect(headers(screen.container).map((header) => header.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    // Opening and closing is the list's own state: the preview never rebuilds for it.
    expect(changes).not.toHaveBeenCalled();
  });

  it('shows a collapsed card’s summary on its header', () => {
    const screen = renderList([pyramid('first', 20), pyramid('second', 18)]);

    expect(headers(screen.container)[1].getAttribute('aria-label')).toBe(
      'Block 2: mobile.session.preGeneratorPyramid. V18 · mobile.session.preGeneratorBlockSummarySteps(5) · mobile.session.preGeneratorBlockSummaryPerStep(1)',
    );
    // The open card's header names it apart from its selected type chip.
    expect(headers(screen.container)[0].getAttribute('aria-label')).toBe('Block 1: mobile.session.preGeneratorPyramid');
    expect(screen.getAllByLabelText('Block 1, mobile.session.preGeneratorPyramid')).toHaveLength(1);
  });

  it('moves and removes any block from its menu, the first included', () => {
    renderList([pyramid('first', 20), pyramid('second', 18), pyramid('third', 16)]);

    // Moves that can't happen are left out.
    expect(menu(1).labels).toEqual([
      'mobile.session.preGeneratorMoveBlockDown',
      'mobile.session.preGeneratorRemoveBlock',
    ]);
    expect(menu(3).labels).toEqual([
      'mobile.session.preGeneratorMoveBlockUp',
      'mobile.session.preGeneratorRemoveBlock',
    ]);

    selectMenuAction(1, 'mobile.session.preGeneratorMoveBlockDown');
    expect(lastSelection().blocks.map((block) => block.id)).toEqual(['second', 'first', 'third']);

    selectMenuAction(1, 'mobile.session.preGeneratorRemoveBlock');
    expect(lastSelection().blocks.map((block) => block.id)).toEqual(['first', 'third']);
  });

  it("tells a warm-up at position 2 that it ramps to block 3's grade", () => {
    const screen = renderList([pyramid('first', 12), warmUp('warm'), pyramid('third', 20)]);

    fireEvent.click(headers(screen.container)[1]);

    expect(screen.getByText('mobile.session.preGeneratorWarmUpTarget(V20,3)')).toBeTruthy();
  });

  it('tells a trailing warm-up it eases off from the last block before it', () => {
    const screen = renderList([pyramid('first', 12), warmUp('warm')]);

    expect(headers(screen.container)[1].getAttribute('aria-label')).toContain(
      'mobile.session.preGeneratorCoolDownSummaryEasesOff(V12)',
    );
    fireEvent.click(headers(screen.container)[1]);
    expect(screen.getByText('mobile.session.preGeneratorCoolDownFrom(V12,1)')).toBeTruthy();

    act(() => segments.byLabel.get('mobile.session.preGeneratorWarmUp')?.('extended'));
    expect(lastSelection().blocks[1]).toEqual({ ...warmUp('warm'), warmUpType: 'extended' });
  });

  it('lets a warm-up ramp to a picked grade, then back to Automatic', () => {
    // The first card starts open.
    const screen = renderList([warmUp('warm'), pyramid('main', 20)]);
    expect(rails.drawn.at(-1)).toMatchObject({ selectedDifficultyId: null, consensusDifficultyId: 20 });

    act(() => rails.drawn.at(-1)?.onSelect(16));
    expect(lastSelection().blocks[0]).toEqual({ ...warmUp('warm'), targetGrade: 16 });
    expect(screen.getByText('mobile.session.preGeneratorWarmUpPickedTarget(V16)')).toBeTruthy();
    // A new length keeps the picked grade.
    act(() => segments.byLabel.get('mobile.session.preGeneratorWarmUp')?.('extended'));
    expect(lastSelection().blocks[0]).toEqual({ ...warmUp('warm'), warmUpType: 'extended', targetGrade: 16 });

    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorWarmUpAutomatic'));
    expect(lastSelection().blocks[0]).toEqual({ ...warmUp('warm'), warmUpType: 'extended' });
    expect(screen.getByText('mobile.session.preGeneratorWarmUpTarget(V20,2)')).toBeTruthy();
  });

  it("names a picked grade on a closed warm-up card's summary", () => {
    const screen = renderList([pyramid('main', 20), { ...warmUp('warm'), targetGrade: 16 }, pyramid('last', 18)]);

    expect(headers(screen.container)[1].getAttribute('aria-label')).toContain(
      'mobile.session.preGeneratorWarmUpSummaryRamps(V16)',
    );
  });

  it('offers no grade to pick on a trailing warm-up, which eases off instead', () => {
    const screen = renderList([pyramid('first', 12), { ...warmUp('warm'), targetGrade: 18 }]);
    fireEvent.click(headers(screen.container)[1]);

    expect(rails.drawn.some((rail) => rail.consensusDifficultyId !== undefined)).toBe(false);
    expect(screen.getByText('mobile.session.preGeneratorCoolDownFrom(V12,1)')).toBeTruthy();
  });

  it('turns a trailing warm-up back into a ramp once a block is added after it', () => {
    const screen = renderList([pyramid('first', 12), warmUp('warm')]);

    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorAddBlock'));

    // The new block opens; the warm-up's card stays closed and now ramps to it.
    expect(headers(screen.container)[1].getAttribute('aria-label')).toContain(
      'mobile.session.preGeneratorWarmUpSummaryRamps(V12)',
    );
  });

  it('tells a warm-up with no workout block on either side it has nothing to ramp to', () => {
    const screen = renderList([warmUp('first'), warmUp('second')]);

    expect(headers(screen.container)[1].getAttribute('aria-label')).toContain(
      'mobile.session.preGeneratorWarmUpSummaryNoTarget',
    );
    // The first card opens on render.
    expect(screen.getByText('mobile.session.preGeneratorWarmUpNoTarget')).toBeTruthy();
  });

  it('switches a block to a warm-up and back from its chips', () => {
    const screen = renderList([pyramid('first', 20), pyramid('second', 18)]);

    fireEvent.click(screen.getByLabelText('Block 1, mobile.session.preWorkoutSectionWarmUp'));
    expect(lastSelection().blocks[0]).toEqual(warmUp('first'));

    // Back to a workout at the grade of the block after it.
    fireEvent.click(screen.getByLabelText('Block 1, mobile.session.preGeneratorVolume'));
    expect(lastSelection().blocks[0]).toEqual(workout('first', { ...DEFAULT_VOLUME_OPTIONS, targetGrade: 18 }));
  });

  it("sets the open block's own filters, leaving the other blocks' alone", () => {
    const screen = renderList([pyramid('first', 20), pyramid('second', 18)]);

    // Only the open card shows its filters.
    expect(screen.container.querySelectorAll('[data-filters]')).toHaveLength(1);
    fireEvent.click(
      screen.getByLabelText('mobile.session.preGeneratorClimbBias, mobile.session.preGeneratorClimbBiasAttempted'),
    );

    expect(lastSelection().blocks.map((block) => block.filters.climbBias)).toEqual(['attempted', 'unfamiliar']);
  });

  it('marks a closed card whose filters are not the defaults', () => {
    const screen = renderList([pyramid('first', 20), warmUp('warm', STRICT), warmUp('plain')]);

    expect(headers(screen.container)[1].getAttribute('aria-label')).toContain(
      ' · mobile.session.preGeneratorBlockSummaryFiltered',
    );
    expect(headers(screen.container)[2].getAttribute('aria-label')).not.toContain('Filtered');
  });

  it("gives a new block the last block's filters, and keeps them through a type change", () => {
    const screen = renderList([pyramid('first', 20), warmUp('warm', STRICT)]);

    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorAddBlock'));
    const addedId = lastSelection().blocks[2].id;
    expect(lastSelection().blocks[2]).toEqual(workout(addedId, { ...DEFAULT_LADDER_OPTIONS, targetGrade: 20 }, STRICT));

    // The new block opens on add; turning it into a warm-up keeps its filters.
    fireEvent.click(screen.getByLabelText('Block 3, mobile.session.preWorkoutSectionWarmUp'));
    expect(lastSelection().blocks[2]).toEqual(warmUp(addedId, STRICT));
  });

  it('offers Set angle only on a board whose angle can change, starting at its angle', () => {
    const fixed = renderList([pyramid('first', 20)]);
    expect(fixed.queryByLabelText('Block 1, mobile.session.preGeneratorSetAngle')).toBeNull();
    fixed.unmount();

    const screen = render(
      createElement(Harness, { initial: { ...NO_WORKOUT, blocks: [pyramid('first', 20)] }, adjustableAngle: 25 }),
    );
    fireEvent.click(screen.getByLabelText('Block 1, mobile.session.preGeneratorSetAngle'));
    expect(lastSelection().blocks[0]).toEqual({
      id: 'first',
      kind: 'setAngle',
      angle: 25,
      filters: DEFAULT_WORKOUT_FILTERS,
    });

    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorSetAngleOption(40)'));
    expect(lastSelection().blocks[0]).toMatchObject({ kind: 'setAngle', angle: 40 });
    expect(screen.getByText('mobile.session.preGeneratorSetAngleNote(40)')).toBeTruthy();
  });

  it('greys out Add a block at five blocks', () => {
    const screen = renderList([warmUp('w1'), pyramid('b2', 20), warmUp('w3'), pyramid('b4', 18), pyramid('b5', 16)]);

    const addRow = screen.getByLabelText('mobile.session.preGeneratorBlockLimit(5)');
    expect(addRow).toHaveProperty('disabled', true);
    expect(screen.queryByLabelText('mobile.session.preGeneratorAddBlock')).toBeNull();
  });

  it('scrolls a card into view once, after it opens', () => {
    const screen = renderList([pyramid('first', 20), pyramid('second', 18)]);

    // A card that was open from the start is not scrolled to.
    act(() => layouts.byTestId.get('workout-block-1')?.());
    expect(revealBlock).not.toHaveBeenCalled();

    fireEvent.click(headers(screen.container)[1]);
    act(() => layouts.byTestId.get('workout-block-2')?.());
    act(() => layouts.byTestId.get('workout-block-2')?.());

    expect(revealBlock).toHaveBeenCalledTimes(1);
    expect(revealBlock).toHaveBeenCalledWith(screen.getByTestId('workout-block-2'));

    fireEvent.click(screen.getByLabelText('mobile.session.preGeneratorAddBlock'));
    act(() => layouts.byTestId.get('workout-block-3')?.());
    expect(revealBlock).toHaveBeenCalledTimes(2);
  });

  describe('timed block chips', () => {
    const TIMED_CHIP_LABELS = [
      'Block 1, mobile.session.preGeneratorOnTheMinute',
      'Block 1, mobile.session.preGeneratorFourByFour',
      'Block 1, mobile.session.preGeneratorLimitBouldering',
    ];

    // Rendered with no FeatureFlagsProvider: a phone that has not fetched flags still offers them.
    it('are on every card with no flag provider, and turn a block into a 4x4 at its grade', () => {
      const screen = renderList([pyramid('first', 20)]);

      for (const label of TIMED_CHIP_LABELS) {
        expect(screen.getByLabelText(label)).toBeTruthy();
      }
      fireEvent.click(screen.getByLabelText('Block 1, mobile.session.preGeneratorFourByFour'));

      expect(lastSelection().blocks[0]).toEqual(workout('first', { ...DEFAULT_FOUR_BY_FOUR_OPTIONS, targetGrade: 20 }));
    });
  });
});
