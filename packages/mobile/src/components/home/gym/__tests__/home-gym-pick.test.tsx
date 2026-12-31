// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GymPickRow } from '@boardsesh/graphql/operations';

const phone = vi.hoisted(() => ({ fontScale: 1, grade: 'V2–V6' as string | null }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ style, children, testID }: { style?: { flexDirection?: string }; children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID, 'data-direction': style?.flexDirection }, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: phone.fontScale }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options ? `${options.count} climbs` : key),
  }),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../lib/playlists/playlist-cover-grade', () => ({
  playlistCoverGradeProps: () => ({}),
  usePlaylistCoverGrade: () => phone.grade,
}));
vi.mock('../../../../lib/playlists/playlist-cover-board', () => ({
  playlistCoverRenderProps: () => ({}),
  resolvePlaylistCoverRender: () => null,
}));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({
  PlaylistCoverArt: () => <i data-testid="cover" />,
  gradeCoverAccessibilityLabel: (grade: string) => `Grades ${grade}`,
}));
vi.mock('../../../NavigationChevron', () => ({ NavigationChevron: () => <i data-testid="chevron" /> }));
vi.mock('../../../Card', () => ({
  Card: (card: { children: ReactNode; onPress: () => void; accessibilityLabel: string }) => (
    <button onClick={card.onPress} aria-label={card.accessibilityLabel}>
      {card.children}
    </button>
  ),
}));
vi.mock('../../../Text', () => ({
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => (
    <p data-lines={numberOfLines}>{children}</p>
  ),
}));

import { HomeGymPick } from '../HomeGymPick';

const pickNamed = (name: string) =>
  ({
    board: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 },
    playlist: { uuid: 'list-1', name, boardType: 'kilter', climbCount: 24, coverClimbs: [] },
  }) as unknown as GymPickRow;

beforeEach(() => {
  phone.fontScale = 1;
  phone.grade = 'V2–V6';
});
afterEach(cleanup);

it('says the list, its grades and its climbs in one button, and opens it as the first pick', () => {
  const onOpen = vi.fn();
  const pick = pickNamed('House classics');
  render(<HomeGymPick pick={pick} onOpen={onOpen} />);
  const button = screen.getByRole('button');
  expect(button.getAttribute('aria-label')).toBe(
    'mobile.home.sections.gym.picks, House classics, Grades V2–V6, 24 climbs',
  );
  fireEvent.click(button);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(pick, 0);
});

it('leaves out grades nobody knows', () => {
  phone.grade = null;
  render(<HomeGymPick pick={pickNamed('House classics')} onOpen={vi.fn()} />);
  expect(screen.getByRole('button').getAttribute('aria-label')).not.toContain('Grades');
});

it('gives a long name lines beside the cover, and the whole width at a large text size', () => {
  const long = 'Everything the setters liked on the old wall before the reset';
  render(<HomeGymPick pick={pickNamed(long)} onOpen={vi.fn()} />);
  expect(screen.getByTestId('home-gym-pick').dataset.direction).toBe('row');
  expect(screen.getByText(long).dataset.lines).toBe('3');
  cleanup();
  phone.fontScale = 1.35;
  render(<HomeGymPick pick={pickNamed(long)} onOpen={vi.fn()} />);
  expect(screen.getByTestId('home-gym-pick').dataset.direction).toBeUndefined();
  expect(screen.queryByTestId('chevron')).toBeNull();
});
