// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import { readClips, type ReadClip } from '../../../lib/attempts/review-groups';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewStrip } from '../ReviewStrip';

type List = {
  horizontal: boolean;
  data: ReadClip[];
  initialScrollIndex: number;
  getItemLayout: (rows: ReadClip[], index: number) => { length: number; offset: number };
  renderItem: (entry: { item: ReadClip; index: number }) => ReactNode;
};

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  FlatList: ({ horizontal, data, initialScrollIndex, getItemLayout, renderItem }: List) => {
    const layout = getItemLayout(data, initialScrollIndex);
    return (
      <section
        aria-label={horizontal ? 'horizontal' : 'vertical'}
        data-position={layout.offset}
        data-step={layout.length}
      >
        {renderItem({ item: data[initialScrollIndex], index: initialScrollIndex })}
      </section>
    );
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {} }) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: ReviewClip }) => <span>{attempt.id}</span>,
}));

const archive = { current: () => true } as Archive;
const clips: ReviewClip[] = Array.from({ length: 50 }, (_, index) => ({
  id: String(index),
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
const props = { archive, readings: read(clips), currentId: '34', onChoose: vi.fn(), disabled: false };

afterEach(cleanup);

describe('review poster orientation', () => {
  it('keeps the current poster and resets offsets when the player switches axes', () => {
    const { rerender } = render(<ReviewStrip {...props} vertical />);
    const vertical = screen.getByRole('region', { name: 'vertical' });
    expect(vertical.dataset.position).toBe(String(34 * 78));
    expect(screen.getByRole('button').textContent).toBe('34');
    rerender(<ReviewStrip {...props} compact />);
    const horizontal = screen.getByRole('region', { name: 'horizontal' });
    expect(horizontal).not.toBe(vertical);
    expect(horizontal.dataset.position).toBe(String(34 * 56));
    expect(screen.getByRole('button').textContent).toBe('34');
  });

  it('replaces the poster and former ascent badge with a missing-file indicator', () => {
    const missing: ReviewClip = { ...clips[0], outcome: 'send', missing: true };
    render(<ReviewStrip {...props} readings={read([missing])} currentId={missing.id} vertical />);
    expect(screen.getByRole('button').textContent).toBe('error');
  });
});
