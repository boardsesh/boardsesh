// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Avatar', () => ({ Avatar: () => <i data-testid="face" /> }));
vi.mock('../../Button', () => ({ Button: ({ title }: { title: string }) => <button>{title}</button> }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);

import { styleOf } from '../../video-post/__tests__/fake-native';
import { pageLayout } from '../page-layout';
import type { SavedLineProps } from '../SavedLine';
import { VideoNames, type VideoNamesProps } from '../VideoNames';
import { VideoRail } from '../VideoRail';

/** Where the scrubber takes a finger, above its own line. As in `PageScrubber`. */
const SCRUBBER_ABOVE = 34;

/** Whether a finger here is taken, by the rules of React Native: `none` hides all of it, `box-none` only itself. */
function takesTouch(target: Element, root: Element): boolean {
  const chain: Element[] = [];
  for (let each: Element | null = target; each && each !== root; each = each.parentElement) {
    chain.push(each);
  }
  const touchOf = (each: Element) => (each.hasAttribute('data-style') ? styleOf(each).pointerEvents : undefined);
  if (chain.some((each) => touchOf(each) === 'none')) {
    return false;
  }
  return chain.some(
    (each) => each.tagName === 'BUTTON' || (each.hasAttribute('data-style') && touchOf(each) !== 'box-none'),
  );
}
const names = (more: Partial<VideoNamesProps> = {}) =>
  render(
    <VideoNames
      name="Morgan"
      face={{ name: 'Morgan', avatarUrl: null }}
      climbName="Left Hand First"
      climbLine="V6 · 40°"
      onOpenClimb={null}
      place="Kilter"
      {...more}
    />,
  ).container;

afterEach(cleanup);

describe('a finger on what stands over the video', () => {
  it('is on the video everywhere but on a button', () => {
    const root = names({ follow: <button>Follow</button> });
    const taken = (words: string) => takesTouch(screen.getByText(words), root);
    expect(['Morgan', 'Left Hand First', 'V6 · 40°', 'Kilter', 'Follow'].map(taken)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(takesTouch(screen.getByTestId('face'), root)).toBe(false);
    // The room between them.
    expect([...root.querySelectorAll('[data-style]')].filter((each) => takesTouch(each, root))).toEqual([]);
  });

  it('opens the climb where there is something to open, and still not from its state', () => {
    const root = names({ onOpenClimb: () => {}, line: 'Posting', note: 'Almost there' });
    const taken = (words: string) => takesTouch(screen.getByText(words), root);
    expect(['Left Hand First', 'V6 · 40°', 'Posting', 'Almost there'].map(taken)).toEqual([true, true, false, false]);
  });

  it('opens the gym from the words that name it, and not from beside them or from the note', () => {
    const onOpen = vi.fn();
    const onOpenClimb = vi.fn();
    const place = 'Kilter Fullride · Blochaus';
    const root = names({ place, gym: { name: 'Blochaus', onOpen }, onOpenClimb, note: 'Only some see this' });
    const gym = screen.getByRole('button', { name: 'Open Blochaus' });
    // It is read out with the board in it.
    expect([gym.textContent, gym.getAttribute('data-value')]).toEqual([place, place]);
    expect(takesTouch(screen.getByText('Only some see this'), root)).toBe(false);
    const taking = [...root.querySelectorAll('[data-style]')].filter((each) => takesTouch(each, root));
    expect(taking.map((each) => each.getAttribute('aria-label'))).toEqual([
      'Left Hand First, V6 · 40°',
      'Open Blochaus',
    ]);
    fireEvent.click(gym);
    expect([onOpen.mock.calls.length, onOpenClimb.mock.calls.length]).toEqual([1, 0]);
    fireEvent.click(screen.getByText('Left Hand First'));
    expect([onOpen.mock.calls.length, onOpenClimb.mock.calls.length]).toEqual([1, 1]);
  });

  /** Every line from the bottom up, in points above the line of the scrubber, and what each button takes. */
  const linesUp = (more: Partial<VideoNamesProps>) => {
    const root = names({ place: 'Kilter Fullride · Blochaus', onOpenClimb: () => {}, ...more }).firstElementChild!;
    const height = root.children.length === 4 ? [44, 22, 18, 18] : [44, 22, 18];
    const [size, insets] = [
      { width: 402, height: 874 },
      { top: 62, bottom: 34, left: 0, right: 0 },
    ];
    const page = pageLayout(size, insets, null);
    // The box of the names is out of the scrubber's reach, with everything in it that takes a finger.
    const box = page.names.bottom - (size.height - page.bar.top);
    expect(box).toBeGreaterThanOrEqual(SCRUBBER_ABOVE);
    let bottom = box + Number(styleOf(root).paddingBottom);
    const lines = [...root.children].reverse().map((line, up) => {
      const { marginVertical: air = 0, ...style } = styleOf(line) as { marginVertical?: number; minHeight?: number };
      const words = { from: bottom + air, to: bottom + air + height[height.length - 1 - up] };
      const slop = JSON.parse(line.getAttribute('data-slop') ?? '{"top":0,"bottom":0}');
      bottom = words.to + air + Number(styleOf(root).gap);
      return { words, touch: { from: words.from - slop.bottom, to: words.to + slop.top }, minHeight: style.minHeight };
    });
    cleanup();
    expect(Math.min(...lines.map(({ touch }) => touch.from))).toBeGreaterThanOrEqual(box);
    return lines;
  };
  const GYM = { name: 'Blochaus', onOpen: () => {} };

  it('has the names in the same spot with and without a gym', () => {
    for (const note of [null, 'Only some see this']) {
      const [plain, withGym] = [null, GYM].map((gym) => linesUp({ gym, note }).map(({ words }) => words));
      expect(withGym).toEqual(plain);
    }
    // Nothing but the words makes that line as high as it is.
    names({ gym: GYM });
    expect(styleOf(screen.getByRole('button', { name: 'Open Blochaus' }))).toEqual({
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    });
  });

  it('gives the gym the height of a finger, with or without a note under it, and the climb what is above it', () => {
    for (const note of [null, 'Only some see this']) {
      const [gym, climb] = linesUp({ gym: GYM, note }).slice(note ? 1 : 0);
      expect(gym.touch.to - gym.touch.from).toBe(44);
      expect([gym.touch.to, climb.touch.from]).toEqual([climb.words.from, climb.words.from]);
      expect(climb.touch.to - climb.touch.from).toBeGreaterThanOrEqual(33);
    }
  });

  it('has See list above all of them, in a box of its own', () => {
    const action = { label: 'See list', onPress: () => {} };
    const all = { gym: GYM, onOpenClimb: () => {}, follow: <button>Follow</button> };
    const lines: SavedLineProps[] = [
      { words: 'Saved', action },
      { words: 'It is full.', isWrong: true, action },
    ];
    for (const saved of lines) {
      const [line, climber] = names({ ...all, saved }).firstElementChild!.children;
      const list = screen.getByRole('button', { name: 'See list' });
      expect([line?.contains(list), climber?.contains(screen.getByText('Follow'))]).toEqual([true, true]);
      // Its touch ends with its box, and no margin pulls that over the climber or over Follow.
      const slop = JSON.parse(list.getAttribute('data-slop') ?? '{}');
      const { paddingTop, paddingBottom } = styleOf(list.parentElement);
      expect([paddingTop, paddingBottom]).toEqual([slop.top, slop.bottom]);
      expect(slop.top + 18 + slop.bottom).toBeGreaterThanOrEqual(44);
      const boxes = [line, ...(line?.querySelectorAll('[data-style]') ?? [])].map((each) => styleOf(each ?? null));
      expect(boxes.flatMap((box) => Object.keys(box)).filter((key) => key.startsWith('margin'))).toEqual([]);
      cleanup();
    }
  });

  it('leaves the climb its reach where the place is only words', () => {
    const [, climb] = linesUp({});
    expect(climb.touch.to - climb.touch.from).toBeGreaterThanOrEqual(40);
  });

  it('keeps a long gym on one line', () => {
    for (const gym of [null, GYM]) {
      names({ place: 'Kilter Fullride · Blochaus', gym });
      expect(screen.getByText('Kilter Fullride · Blochaus').getAttribute('data-lines')).toBe('1');
      cleanup();
    }
  });

  it('has no place to open while it says how the video is doing', () => {
    names({ line: 'Posting', gym: { name: 'Blochaus', onOpen: () => {} } });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is on the video between the buttons on the right', () => {
    const { container } = render(
      <VideoRail buttons={[{ key: 'compare', icon: 'compare', label: 'Compare', onPress: () => {} }]} />,
    );
    expect(styleOf(container.firstElementChild).pointerEvents).toBe('box-none');
    expect(takesTouch(screen.getByText('Compare'), container)).toBe(true);
  });
});
