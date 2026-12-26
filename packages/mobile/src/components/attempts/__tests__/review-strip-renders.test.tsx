// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, memo, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import { readClips, type ReadClip } from '../../../lib/attempts/review-groups';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewStrip } from '../ReviewStrip';

const spies = vi.hoisted(() => ({ poster: vi.fn(), tile: vi.fn(), renderer: vi.fn() }));
type List = {
  data: ReadClip[];
  renderItem: (row: { item: ReadClip; index: number }) => ReactNode;
};
type Button = { children: ReactNode; accessibilityLabel: string; disabled: boolean; onPress: () => void };

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  FlatList: ({ data, renderItem }: List) => {
    spies.renderer(renderItem);
    return data.map((item, index) => <Fragment key={item.clip.id}>{renderItem({ item, index })}</Fragment>);
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fields?: { index: number; total: number }) =>
      fields ? [fields.index, fields.total].join('/') : key,
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {} }) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ accessibilityLabel, children, disabled, onPress }: Button) => {
    spies.tile(accessibilityLabel);
    return (
      <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
        {children}
      </button>
    );
  },
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../AttemptStill', () => ({
  AttemptStill: memo(function AttemptStill({ attempt }: { attempt: { id: string } }) {
    spies.poster(attempt.id);
    return <span>{attempt.id}</span>;
  }),
}));

const clips: ReviewClip[] = ['one', 'two', 'three'].map((id) => ({
  id,
  filmedMs: null,
  addedAt: 1,
  bytes: 64,
  durationMs: 5000,
  width: 720,
  height: 1280,
  project: null,
  outcome: null,
}));
const read = (rows: ReviewClip[]) => readClips(rows, new Map(), new Map());
const props = {
  archive: { current: () => true } as Archive,
  readings: read(clips),
  currentId: 'one',
  onChoose: vi.fn(),
  disabled: false,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('updates only the changed tiles and keeps the same posters when saving a verdict', () => {
  const { rerender } = render(<ReviewStrip {...props} />);
  expect(spies.poster.mock.calls.flat()).toEqual(['one', 'two', 'three']);
  spies.tile.mockClear();
  const updated = clips.map((clip) => ({ ...clip, outcome: clip.id === 'one' ? ('try' as const) : null }));
  rerender(<ReviewStrip {...props} readings={read(updated)} currentId="two" />);
  expect(spies.tile.mock.calls.flat()).toEqual(['1/3, bulk.attempt, bulk.choose', '2/3, bulk.unreviewed']);
  rerender(<ReviewStrip {...props} readings={read(updated)} currentId="two" disabled />);
  const third = screen.getByRole('button', { name: '3/3, bulk.unreviewed' });
  fireEvent.click(third);
  expect(props.onChoose).not.toHaveBeenCalled();
  rerender(<ReviewStrip {...props} readings={read(updated)} currentId="two" />);
  fireEvent.click(third);
  expect(props.onChoose).toHaveBeenCalledWith('three');
  expect(spies.poster).toHaveBeenCalledTimes(3);
});

it('updates spoken positions without replacing the list renderer or remaining posters', () => {
  const { rerender } = render(<ReviewStrip {...props} />);
  const renderer = spies.renderer.mock.calls[0][0];
  rerender(<ReviewStrip {...props} readings={read(clips.slice(0, 2))} />);
  expect(screen.getByRole('button', { name: '2/2, bulk.unreviewed' })).toBeTruthy();
  expect(spies.renderer).toHaveBeenLastCalledWith(renderer);
  expect(spies.poster).toHaveBeenCalledTimes(3);
});
