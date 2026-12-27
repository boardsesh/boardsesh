// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { videoDays } from '../sorted-videos';
import { VideoRow } from '../VideoRow';
import { film } from './clips';

vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: [] }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: {}, systemColors: {}, selection: {} }),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, longPressAccessibilityLabel }: { title: string; longPressAccessibilityLabel: string }) => (
    <button aria-label={longPressAccessibilityLabel}>{title}</button>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../StatusPill', () => ({ StatusPill: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
afterEach(cleanup);

it.each([
  ['', 'Unknown Climb'],
  ['The ridge', 'The ridge'],
])('a climb called "%s" is shown as %s', (climbName, shown) => {
  const [{ videos }] = videoDays([{ ...film('one', 1), climbName }], new Set(), 'en-US', 'No day');
  const nothing = () => null;
  render(
    <VideoRow
      video={videos[0]}
      cloud={null}
      hasClimb
      isSelected={null}
      stillOf={nothing}
      gradeOf={nothing}
      onOpen={vi.fn()}
      onSelect={vi.fn()}
    />,
  );
  const row = screen.getByRole('button');
  expect(row.textContent).toBe(shown);
  expect(row.getAttribute('aria-label')).toContain(shown);
});
