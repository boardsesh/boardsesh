// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommunitySection } from '../CommunitySection';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: 'div',
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Text', () => ({ Text: 'span' }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../ClimbModerationStatus', () => ({ ClimbModerationStatus: () => null }));
vi.mock('../DifficultyByAngleChart', () => ({ DifficultyByAngleChart: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useClimbStatsHistory: () => ({ data: undefined }) }));
vi.mock('@boardsesh/board-react', () => ({
  useEffectiveClimbStats: (_board: string, _layout: number, _uuid: string, _angle: number, stats: unknown) => stats,
}));

function renderCommunity(qualityAverage: string) {
  return render(
    <CommunitySection
      climbUuid="19FB19774B3E475DB4BA5C087A0D8EDB"
      boardName="tension"
      layoutId={10}
      angle={40}
      ascensionistCount={6401}
      qualityAverage={qualityAverage}
    />,
  ).container;
}

describe('CommunitySection quality', () => {
  it.each([
    ['4.975886448583503', '5.0', 5], // Anything at 40°
    ['4.46', '4.5', 5],
    ['4.44', '4.4', 4],
  ] as const)('rounds stars from the displayed average for %s', (average, label, filled) => {
    const section = renderCommunity(average);
    expect(section.textContent).toContain(`${label} · mobile.community.avgQuality`);
    expect(section.querySelectorAll('[data-icon="star.fill"]')).toHaveLength(filled);
    expect(section.querySelectorAll('[data-icon="star"]')).toHaveLength(5 - filled);
  });

  it('hides the entire rating for an unrated climb with ascents', () => {
    const section = renderCommunity('0');
    expect(section.textContent).not.toContain('mobile.community.avgQuality');
    expect(section.querySelector('[data-icon^="star"]')).toBeNull();
    expect(section.textContent).toContain('mobile.community.ascensionists');
  });
});
