// @vitest-environment jsdom
// The Profile's Grades card under 12 sends draws Progress's dot strip, easiest grade first; from 12
// it draws its bars, hardest first.
import type { GradePyramidRow } from '@boardsesh/profile-stats';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type ElementProps = { children?: ReactNode; testID?: string; accessibilityLabel?: string };

vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel }: ElementProps) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, borderRadius: { sm: 4 } }));
vi.mock('../../Text', () => ({ Text: ({ children }: ElementProps) => createElement('span', {}, children) }));
vi.mock('../../you/profile-chart-colors', () => ({ gradeBadgeColor: (grade: string) => `color-${grade}` }));
vi.mock('../ProfileCard', () => ({
  ProfileCard: ({ headline, children }: { headline?: string; children?: ReactNode }) =>
    createElement('section', {}, createElement('h3', {}, headline), children),
}));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({
    t: (key: string, options?: { grade?: string; count?: number; first?: string; second?: string }) =>
      [key, options?.grade ?? options?.first, options?.count ?? options?.second].filter(Boolean).join(':'),
    grade: (row: { difficulty: number }) => `V${row.difficulty}`,
  }),
}));

import { GradePyramidCard } from '../GradePyramidCard';

/** Hardest first, as `ProfileSummary.gradePyramid`. */
function pyramid(sendsByGrade: Record<number, number>): GradePyramidRow[] {
  return Object.entries(sendsByGrade)
    .map(([difficulty, sends]) => ({ difficulty: Number(difficulty), boardType: 'kilter', sends, flashes: 0 }))
    .sort((left, right) => right.difficulty - left.difficulty);
}

const gradeLabels = (root: HTMLElement) =>
  [...root.querySelectorAll('span')].map((label) => label.textContent).filter((text) => /^V\d+$/.test(text ?? ''));

afterEach(() => {
  cleanup();
});

describe('GradePyramidCard', () => {
  it('draws one dot per send, easiest grade first, under 12 sends', () => {
    const { container, getByTestId } = render(
      <GradePyramidCard rows={pyramid({ 3: 4, 4: 3, 5: 1 })} perspective="self" />,
    );

    const dots = getByTestId('profile-grade-dots');
    expect(dots.getAttribute('aria-label')).toBe(
      'mobile.profileSummary.grades.rowA11y:V3:4, mobile.profileSummary.grades.rowA11y:V4:3, mobile.profileSummary.grades.rowA11y:V5:1',
    );
    expect(gradeLabels(container)).toEqual(['V3', 'V4', 'V5']);
    // The headline is the wording the arrival replay's pyramid note uses too.
    expect(container.querySelector('h3')?.textContent).toBe('mobile.profileSummary.grades.headlineTwo:V3:V4');
  });

  it('draws its bars, hardest first, from 12 sends', () => {
    const { container, queryByTestId } = render(
      <GradePyramidCard rows={pyramid({ 3: 6, 4: 5, 5: 1 })} perspective="self" />,
    );

    expect(queryByTestId('profile-grade-dots')).toBeNull();
    expect(gradeLabels(container)).toEqual(['V5', 'V4', 'V3']);
  });
});
