// @vitest-environment jsdom
// The Benchmarks card: the board's own word for the title, the closest grade in words, "All time"
// over a month or year, and a check (not a colour) on each complete grade.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type ElementProps = {
  children?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityState?: { busy?: boolean };
};

const windowSize = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel, accessibilityState }: ElementProps) =>
    createElement(
      'div',
      { 'data-testid': testID, 'aria-label': accessibilityLabel, 'aria-busy': accessibilityState?.busy },
      children,
    ),
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => windowSize,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, borderRadius: { sm: 4 } }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({}) }));
vi.mock('../../../lib/profile-benchmarks/use-profile-benchmarks', () => ({ useProfileBenchmarks: vi.fn() }));
vi.mock('../../Text', () => ({ Text: ({ children }: ElementProps) => createElement('span', {}, children) }));
vi.mock('../../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }),
}));
vi.mock('../../ShelfHeader', () => ({ SHELF_SECTION_GAP: 24 }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    testID,
    accessibilityLabel,
    accessibilityHint,
    onPress,
  }: ElementProps & { accessibilityHint?: string; onPress?: () => void }) =>
    createElement(
      'button',
      { 'data-testid': testID, 'aria-label': accessibilityLabel, title: accessibilityHint, onClick: onPress },
      children,
    ),
}));
vi.mock('../../../lib/profile-benchmarks/use-open-benchmark-grade', () => ({ useOpenBenchmarkGrade: () => vi.fn() }));
vi.mock('../ProfileSummaryView', () => ({ PROFILE_STALE_OPACITY: 0.5 }));
vi.mock('../ProfileCard', () => ({
  ProfileCard: ({
    title,
    caption,
    action,
    headline,
    subline,
    children,
  }: {
    title?: string;
    caption?: string;
    action?: { label: string };
    headline?: string;
    subline?: string;
    children?: ReactNode;
  }) =>
    createElement(
      'section',
      {},
      createElement('h2', {}, title),
      caption ? createElement('small', {}, caption) : null,
      action ? createElement('button', {}, action.label) : null,
      createElement('h3', {}, headline),
      createElement('p', {}, subline),
      children,
    ),
}));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key.replace('mobile.profileSummary.', '')}${JSON.stringify(options)}` : key,
  }),
}));

import { BENCHMARKS_CLOSEST, BENCHMARKS_ONE_COMPLETE } from '../../../dev/fixtures/profile-benchmarks-data';
import { benchmarkModelOf } from '../../../lib/profile-benchmarks/benchmark-model';
import { ProfileBenchmarksCard } from '../benchmarks/ProfileBenchmarksCard';
import { ProfileBenchmarksShelfView } from '../benchmarks/ProfileBenchmarksShelf';

const noop = () => {};

function modelOf(data: typeof BENCHMARKS_CLOSEST) {
  const model = benchmarkModelOf(data, 'v-grade');
  if (!model) {
    throw new Error('fixture has no model');
  }
  return model;
}

afterEach(() => {
  cleanup();
  windowSize.fontScale = 1;
});

describe('ProfileBenchmarksCard', () => {
  it('calls the list Verified on Kilter and names the closest grade', () => {
    const { container } = render(<ProfileBenchmarksCard model={modelOf(BENCHMARKS_CLOSEST)} onSeeAll={noop} />);
    expect(container.querySelector('h2')?.textContent).toBe('mobile.profileSummary.benchmarks.titleVerified');
    expect(container.querySelector('h3')?.textContent).toBe(
      'benchmarks.headlineVerified{"done":14,"total":18,"grade":"V4"}',
    );
    const subline = container.querySelector('p')?.textContent ?? '';
    expect(subline).toContain('benchmarks.overallVerified{\\"done\\":124,\\"total\\":267}');
    expect(subline).toContain('Kilter Original · 40°');
    expect(container.querySelector('small')).toBeNull();
    expect(container.querySelector('button')?.textContent).toBe('mobile.profileSummary.seeAll');
  });

  it('says All time when the Profile shows a month or a year', () => {
    const { container } = render(<ProfileBenchmarksCard model={modelOf(BENCHMARKS_CLOSEST)} allTimeCaption />);
    expect(container.querySelector('small')?.textContent).toBe('mobile.profileSummary.scope.allTime');
    expect(container.querySelector('button')).toBeNull();
  });

  it('calls the list Benchmarks elsewhere and names a finished grade', () => {
    const { container } = render(<ProfileBenchmarksCard model={modelOf(BENCHMARKS_ONE_COMPLETE)} />);
    expect(container.querySelector('h2')?.textContent).toBe('mobile.profileSummary.benchmarks.titleBenchmark');
    expect(container.querySelector('h3')?.textContent).toBe('benchmarks.completeBenchmark{"grade":"V3+"}');
    expect(container.querySelector('p')?.textContent).toContain('Tension Mirror · 40°');
  });

  it.each([1, 3])('marks only complete grades with a check, at font scale %d', (fontScale) => {
    windowSize.fontScale = fontScale;
    const { getByTestId } = render(<ProfileBenchmarksCard model={modelOf(BENCHMARKS_CLOSEST)} />);
    const complete = getByTestId('profile-benchmark-row-16');
    expect(complete.getAttribute('aria-label')).toBe('benchmarks.rowA11yComplete{"grade":"V3","done":14,"total":14}');
    expect(complete.querySelector('[data-icon="tick.fill"]')).not.toBeNull();
    const open = getByTestId('profile-benchmark-row-18');
    expect(open.getAttribute('aria-label')).toBe('benchmarks.rowA11y{"grade":"V4","done":14,"total":18}');
    expect(open.querySelector('[data-icon]')).toBeNull();
    expect(open.textContent).toContain('V4');
    expect(open.textContent).toContain('benchmarks.fraction{"done":14,"total":18}');
  });
});

describe('ProfileBenchmarksCard grade taps', () => {
  it('opens an unfinished grade and leaves a finished one a plain row', () => {
    const onSelectGrade = vi.fn();
    const { getByTestId } = render(
      <ProfileBenchmarksCard model={modelOf(BENCHMARKS_CLOSEST)} onSelectGrade={onSelectGrade} />,
    );
    const open = getByTestId('profile-benchmark-row-18');
    expect(open.tagName).toBe('BUTTON');
    expect(open.getAttribute('title')).toBe('mobile.profileSummary.benchmarks.rowHint');
    fireEvent.click(open);
    expect(onSelectGrade).toHaveBeenCalledWith(expect.objectContaining({ difficulty: 18, maxDifficulty: 19 }));
    expect(getByTestId('profile-benchmark-row-16').tagName).toBe('DIV');
  });

  it("draws no buttons without a handler: someone else's Profile", () => {
    const { container } = render(<ProfileBenchmarksCard model={modelOf(BENCHMARKS_CLOSEST)} />);
    expect(container.querySelectorAll('[data-testid^="profile-benchmark-row-"]').length).toBeGreaterThan(0);
    expect(container.querySelector('button[data-testid^="profile-benchmark-row-"]')).toBeNull();
  });
});

describe('ProfileBenchmarksShelfView', () => {
  it('draws nothing without a model', () => {
    const { container } = render(
      <ProfileBenchmarksShelfView model={null} stale={false} allTimeCaption={false} onOpen={noop} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('marks a stand-in answer busy', () => {
    const { getByTestId } = render(
      <ProfileBenchmarksShelfView model={modelOf(BENCHMARKS_CLOSEST)} stale allTimeCaption={false} onOpen={noop} />,
    );
    expect(getByTestId('profile-benchmarks-shelf').getAttribute('aria-busy')).toBe('true');
  });
});

describe('benchmarkTermOfScope', () => {
  it('reads Verified for a Kilter scope or a Kilter-only climber, Benchmarks otherwise', async () => {
    const { benchmarkTermOfScope } = await import('../benchmarks/use-benchmark-text');
    expect(benchmarkTermOfScope('kilter', ['kilter', 'tension'])).toBe('verified');
    expect(benchmarkTermOfScope('tension', ['kilter'])).toBe('benchmark');
    expect(benchmarkTermOfScope(null, ['kilter'])).toBe('verified');
    expect(benchmarkTermOfScope(null, ['kilter', 'moonboard'])).toBe('benchmark');
    expect(benchmarkTermOfScope(null, [])).toBe('benchmark');
  });
});
