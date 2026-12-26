// @vitest-environment jsdom
// The Climb later bookmark on a row (#6002): what it reads, and what a save redraws.
import { createElement, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ fontScale: 1 }),
  Platform: { OS: 'ios', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: (styles: unknown) => styles },
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
  View: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement('div', { 'aria-label': accessibilityLabel }, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ textStyles: { body: { lineHeight: 22 } }, systemColors: { secondaryLabel: '#8E8E93' } }),
}));
vi.mock('../../hooks/use-display-grade', () => ({
  useBoardseshGradesActive: () => false,
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: 'V4', color: '#111111', isBoardsesh: false }) }),
}));
vi.mock('@boardsesh/board-react', () => ({
  useOptionalBoardLogbook: () => null,
  logbookClimbAngleKey: (climbUuid: string, angle: number) => `${climbUuid}:${angle}`,
  useEffectiveClimbStats: () => ({ ascensionistCount: 0, qualityAverage: null, difficulty: null }),
}));
vi.mock('../../hooks/use-personal-grades', () => ({ usePersonalGradesActive: () => false }));
vi.mock('../../hooks/use-my-grade', () => ({ useMyGrade: () => ({ status: 'none' }) }));
vi.mock('../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../lib/format-climb-stats', () => ({ formatSends: () => 'sends', formatQuality: () => '4.5' }));
vi.mock('../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children) }));
// Drawn by the row itself, so it counts how often the row renders.
const rowRendered = vi.hoisted(() => vi.fn());
vi.mock('../ClimbListThumbnail', () => ({
  ClimbListThumbnail: () => {
    rowRendered();
    return null;
  },
}));
vi.mock('../ClimbPlaylistChips', () => ({ ClimbPlaylistChips: () => null }));
vi.mock('../Icon', () => ({
  Icon: ({ name, color }: { name: string; color: string }) =>
    createElement('span', { 'data-icon': name, 'data-color': color }),
}));

import { climbLaterStore } from '@boardsesh/climb-actions';
import { ClimbListItemContent, type ClimbListItemClimb } from '../ClimbListItemContent';
import { loadSaves, saveOf } from './climb-later-saves';

const climb: ClimbListItemClimb = {
  uuid: 'c1',
  name: 'Boulder Problem',
  frames: 'p1r12',
  difficulty: 'V4',
  quality_average: '4.5',
};

const drawRow = (props: { showSavedForLater?: boolean; climb?: ClimbListItemClimb }) =>
  render(
    <ClimbListItemContent climb={climb} boardName="kilter" layoutId={1} sizeId={1} setIds="1" angle={40} {...props} />,
  ).container;
const bookmark = (container: HTMLElement) => container.querySelector('[data-icon="saved.fill"]');

beforeEach(() => climbLaterStore.reset());

describe('the Climb later bookmark on a climb row', () => {
  it('is filled, in the same neutral grey as the ascent-status glyph, and named', () => {
    loadSaves(saveOf('c1'));
    const container = drawRow({ showSavedForLater: true });
    // This cluster means by shape, not colour.
    expect(bookmark(container)?.getAttribute('data-color')).toBe('#8E8E93');
    expect(bookmark(container)?.closest('[aria-label]')?.getAttribute('aria-label')).toBe('climbLater.savedTo');
    expect(container.querySelector('[data-icon="favorite.fill"]')).toBeNull();
  });

  it('is away while the list loads, for a climb that is not saved, and for one saved on another board', () => {
    expect(bookmark(drawRow({ showSavedForLater: true }))).toBeNull();
    loadSaves(saveOf('c2'), saveOf('c1', 'tension'));
    expect(bookmark(drawRow({ showSavedForLater: true }))).toBeNull();
  });

  it('looks a climb up on its own board, not on the board of the list', () => {
    loadSaves(saveOf('c1', 'tension'));
    const container = drawRow({ showSavedForLater: true, climb: { ...climb, boardType: 'tension' } });
    expect(bookmark(container)).not.toBeNull();
  });

  it('stays away on surfaces that do not ask for it', () => {
    loadSaves(saveOf('c1'));
    expect(bookmark(drawRow({}))).toBeNull();
  });

  it('draws itself on a tap without rendering the row again, and ignores other climbs', () => {
    loadSaves();
    const container = drawRow({ showSavedForLater: true });
    rowRendered.mockClear();

    act(() => void climbLaterStore.beginToggle(saveOf('c2'), saveOf('c2')));
    expect(bookmark(container)).toBeNull();
    act(() => void climbLaterStore.beginToggle(saveOf('c1'), saveOf('c1')));

    expect(bookmark(container)).not.toBeNull();
    expect(rowRendered).not.toHaveBeenCalled();
  });
});
