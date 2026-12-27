// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewTopBar } from '../ReviewTopBar';
import type { VideoReview } from '../use-video-review';

type Pressable = { accessibilityLabel: string; onPress: () => void; disabled: boolean };
type Action = { label: string; onPress: () => void; disabled?: boolean; accessibilityHint?: string };
type Bar = {
  title: string;
  subtitle?: string;
  leading?: { kind: string; onPress: () => void };
  trailing?: Action;
  trailingAccessory?: ReactNode;
};

vi.mock('react-i18next', () => {
  const words = {
    i18n: { language: 'en-US' },
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  };
  return { useTranslation: () => words };
});
vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress, disabled }: Pressable) => (
    <button aria-label={accessibilityLabel} onClick={onPress} disabled={disabled} />
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, subtitle, leading, trailing, trailingAccessory }: Bar) => (
    <>
      <h1>{[title, subtitle].filter(Boolean).join(' | ')}</h1>
      {leading ? <button onClick={leading.onPress}>{leading.kind}</button> : null}
      {trailingAccessory}
      {trailing ? (
        <button onClick={trailing.onPress} disabled={trailing.disabled} title={trailing.accessibilityHint}>
          {trailing.label}
        </button>
      ) : null}
    </>
  ),
}));

const tried = { id: 'tried' };
const sent = { id: 'sent' };

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the bar above the review', () => {
  const calls = { back: vi.fn(), add: vi.fn(), finish: vi.fn(), showList: vi.fn() };
  const say = (patch: object) =>
    ({
      place: { screen: 'list' },
      busy: false,
      count: 2,
      clips: [tried, sent],
      ordered: [tried, sent],
      canAdd: true,
      arrival: null,
      ...calls,
      ...patch,
    }) as unknown as VideoReview;
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

  it('saves with the number it is about to file, and explains itself when there is nothing yet', () => {
    const { rerender } = render(<ReviewTopBar review={say({})} />);
    fireEvent.click(button('bulk.save 2'));
    fireEvent.click(button('bulk.more'));
    fireEvent.click(button('close'));
    expect([calls.finish, calls.add, calls.back].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);
    rerender(<ReviewTopBar review={say({ count: 0, canAdd: false })} />);
    expect(button('bulk.saveNone').disabled).toBe(true);
    expect(button('bulk.saveNone').title).toBe('bulk.saveNoneHint');
    expect(button('bulk.more').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ endings: { running: true } })} />);
    expect(button('bulk.save 2').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ isReading: true })} />);
    expect(button('bulk.save 2').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ clips: [], count: 0 })} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // Some of them are here, and the list is not up yet.
    rerender(<ReviewTopBar review={say({ arrival: { step: 'matching', count: 2 } })} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('offers Undo on the list only while there is something to take back', () => {
    const undo = vi.fn();
    const { rerender } = render(<ReviewTopBar review={say({ canUndo: true, undo })} />);
    fireEvent.click(button('bulk.undo'));
    expect(undo).toHaveBeenCalledTimes(1);
    rerender(<ReviewTopBar review={say({ canUndo: false })} />);
    expect(screen.queryByRole('button', { name: 'bulk.undo' })).toBeNull();
  });

  it('goes back to what is left after a save, and closes when nothing is', () => {
    const { rerender } = render(<ReviewTopBar review={say({ place: { screen: 'saved' }, clips: [sent] })} />);
    fireEvent.click(button('bulk.labelRest 1'));
    expect(calls.showList).toHaveBeenCalledTimes(1);
    rerender(<ReviewTopBar review={say({ place: { screen: 'saved' }, clips: [] })} />);
    expect(screen.queryByText('close')).toBeNull();
    fireEvent.click(button('actions.done'));
    expect(calls.back).toHaveBeenCalledTimes(1);
  });

  it('has the title of the intro until the videos are here', () => {
    const title = () => screen.getByRole('heading').textContent;
    const { rerender } = render(<ReviewTopBar review={say({ clips: [], arrival: { step: 'starting' } })} />);
    expect(title()).toBe('attempts.import');
    rerender(<ReviewTopBar review={say({ clips: [], arrival: { step: 'getting', count: 2 } })} />);
    expect(title()).toBe('attempts.import');
    rerender(<ReviewTopBar review={say({ arrival: { step: 'matching', count: 2 } })} />);
    expect(title()).toBe('bulk.title');
  });

  it('never asks for a label on a video whose file is gone', () => {
    const gone = { id: 'gone', missing: true };
    const saved = { place: { screen: 'saved' } };
    const { rerender } = render(<ReviewTopBar review={say({ ...saved, clips: [sent, gone] })} />);
    button('bulk.labelRest 1');
    rerender(<ReviewTopBar review={say({ ...saved, clips: [gone] })} />);
    button('actions.done');
  });

  it('leaves a single video with a close, and one of many with a way back to the list', () => {
    const reading = { clip: tried };
    const { rerender } = render(
      <ReviewTopBar
        review={say({ place: { screen: 'play' }, isAlone: true, reading, index: 0, ordered: [reading] })}
      />,
    );
    expect(button('close')).toBeTruthy();
    rerender(<ReviewTopBar review={say({ place: { screen: 'play' }, reading, index: 0 })} />);
    expect(button('back')).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toContain('bulk.position 1 2');
  });

  it('offers a single scan, then switches between applying and undoing only that cut', () => {
    const reading = { clip: tried };
    const player = { place: { screen: 'play' }, reading, index: 0, ordered: [reading] };
    const checkSingle = vi.fn();
    const changeTrim = vi.fn();
    const { rerender } = render(<ReviewTopBar review={say({ ...player, isAlone: true, checkSingle })} />);
    fireEvent.click(button('bulk.scanOne'));
    expect(checkSingle).toHaveBeenCalledOnce();
    rerender(<ReviewTopBar review={say({ ...player, changeTrim })} />);
    fireEvent.click(button('bulk.useTrim'));
    rerender(<ReviewTopBar review={say({ ...player, changeTrim, trimmed: true, busy: true })} />);
    expect(button('bulk.undoTrim').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ ...player, changeTrim, trimmed: true })} />);
    fireEvent.click(button('bulk.undoTrim'));
    expect(changeTrim).toHaveBeenCalledTimes(2);
    rerender(<ReviewTopBar review={say(player)} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
