// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Icon', () => ({ Icon: ({ name, color }: Glyph) => <i data-testid={name} data-color={color} /> }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ accessibilityLabel, hitSlop, children }: Pressed) => (
    <button aria-label={accessibilityLabel} data-slop={JSON.stringify(hitSlop)}>
      {children}
    </button>
  ),
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../video-compare/CompareText', () => ({
  CompareText: ({ color, children }: Glyph & { children?: ReactNode }) => <span data-color={color}>{children}</span>,
}));

import { COMPARE_TEXT_SCALE } from '../../video-compare/compare-styles';
import { styleOf } from '../../video-post/__tests__/fake-native';
import { pageLayout, RAIL_WIDTH } from '../page-layout';
import type { SavedLineProps } from '../SavedLine';
import { VideoNames, type VideoNamesProps } from '../VideoNames';
import { VideoRail, type RailButton } from '../VideoRail';

type Glyph = { name?: string; color?: string };
type Pressed = { accessibilityLabel?: string; hitSlop?: object; children?: ReactNode };
const page = (saved: SavedLineProps | null, own: Partial<VideoNamesProps> = {}) => (
  <VideoNames
    name="Morgan"
    face={{ name: 'Morgan', avatarUrl: null }}
    climbName="Left Hand First"
    climbLine="V6 · 40°"
    onOpenClimb={() => {}}
    place="Kilter"
    {...own}
    saved={saved}
  />
);
const SAVED: SavedLineProps = { words: 'Saved', action: { label: 'See list', onPress: () => {} } };
const FULL: SavedLineProps = { ...SAVED, words: 'The list is full.', isWrong: true };
const SE = [
  { width: 375, height: 667 },
  { top: 20, bottom: 0, left: 0, right: 0 },
] as const;
/** The boxes on the page, from the top. */
const rows = () => [...(document.querySelector('[data-style]')?.children ?? [])].map((each) => each.textContent);

afterEach(cleanup);

describe('the line of a save', () => {
  it.each([
    ['a save', SAVED],
    ['a full list', FULL],
  ])('leaves the finger to the video everywhere but on its button, for %s', (_what, saved) => {
    render(page(saved));
    const root = document.querySelector('[data-style]');
    const button = screen.getByRole('button', { name: 'See list' });
    expect(styleOf(screen.getByText(saved.words).parentElement).pointerEvents).toBe('none');
    // Around the button is nothing that takes a finger itself, or keeps it from the button.
    const around: Element[] = [];
    for (let each = button.parentElement; each && root?.contains(each); each = each.parentElement) {
      around.push(each);
    }
    expect(around.length).toBeGreaterThanOrEqual(2);
    expect(around.map((each) => styleOf(each).pointerEvents)).toEqual(around.map(() => 'box-none'));
    const rest = [...(root?.firstElementChild?.querySelectorAll('[data-style]') ?? [])].filter(
      (each) => !around.includes(each) && !button.contains(each),
    );
    expect(rest.map((each) => styleOf(each).pointerEvents)).toEqual(rest.map(() => 'none'));
  });

  it('leaves the names where they are, with and without it', () => {
    const html = () => [...(document.querySelector('[data-style]')?.children ?? [])].map((each) => each.outerHTML);
    const gym = { name: 'Chalk Barn', onOpen: () => {} };
    for (const own of [{}, { gym }, { gym, note: 'Only some see this' }, { line: 'Posting', note: 'Almost there' }]) {
      const { rerender } = render(page(null, own));
      const [before, box] = [html(), styleOf(document.querySelector('[data-style]'))];
      for (const saved of [SAVED, FULL]) {
        rerender(page(saved, own));
        expect(rows()[0]).toContain(saved.words);
        expect(html().slice(1)).toEqual(before);
        expect(styleOf(document.querySelector('[data-style]'))).toEqual(box);
      }
      rerender(page(null, own));
      expect(html()).toEqual(before);
      cleanup();
    }
    // They stand on the bottom, so what is on top of them moves nothing.
    expect(Object.keys(pageLayout(...SE, null).names).sort()).toEqual(['bottom', 'left', 'width']);
  });

  it('is white with a warning in front when it did not work, with the button under the words', () => {
    render(page(FULL));
    const words = screen.getByText(FULL.words);
    const warning = screen.getByTestId('warning');
    expect([words, warning].map((each) => each.getAttribute('data-color'))).toEqual(['#FFFFFF', '#FFFFFF']);
    expect(warning.compareDocumentPosition(words)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // One column for both, and the warning beside it.
    const column = screen.getByRole('button', { name: 'See list' }).parentElement;
    expect(column?.contains(words)).toBe(true);
    expect(column?.contains(warning)).toBe(false);
    expect(styleOf(column)).toMatchObject({ alignItems: 'flex-start' });
    expect(styleOf(column).flexDirection).toBeUndefined();
    cleanup();
    render(page(SAVED));
    expect(screen.queryByTestId('warning')).toBeNull();
  });

  it('has no dot, which would be left alone when the button goes to the next line', () => {
    for (const saved of [SAVED, FULL]) {
      render(page(saved));
      expect(rows()[0]).toBe(`${saved.words}See list`);
      cleanup();
    }
  });

  describe('its plate', () => {
    const plate = () => screen.getByTestId('saved-line-plate');

    it.each([
      ['a save', SAVED],
      ['a full list', FULL],
      ['a problem without a button', { ...FULL, action: null }],
    ])('makes %s readable on a white wall, without any help of the fade', (_what, saved) => {
      render(page(saved));
      expect(plate().compareDocumentPosition(screen.getByText(saved.words))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      const [, grey, , , alpha] = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(
        String(styleOf(plate()).backgroundColor),
      ) as unknown as string[];
      const behind = (Number(grey) * Number(alpha) + 255 * (1 - Number(alpha))) / 255;
      const luminance = ((behind + 0.055) / 1.055) ** 2.4;
      expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(4.5);
    });

    it('is as wide as the words, and stays off the climber and the rail', () => {
      for (const saved of [SAVED, FULL]) {
        render(page(saved));
        const { top, bottom, left, right, ...style } = styleOf(plate()) as Record<string, number>;
        expect([style.position, style.pointerEvents]).toEqual(['absolute', 'none']);
        expect(styleOf(plate().parentElement).alignSelf).toBe('flex-start');
        const { paddingTop, paddingBottom } = styleOf(
          screen.getByRole('button', { name: 'See list' }).parentElement,
        ) as Record<string, number>;
        const around = paddingTop - top;
        expect(around).toBeGreaterThan(0);
        expect([bottom, paddingBottom, -left, -right]).toEqual([0, around, around, around]);
        const { names, rail } = pageLayout(...SE, null);
        expect(names.left + names.width + around).toBeLessThan(rail.left);
        cleanup();
      }
    });

    it('stays under the ✕ on a small phone, at the largest text and in the longest language', () => {
      const { top, names } = pageLayout(...SE, null);
      render(page(FULL));
      const box = styleOf(document.querySelector('[data-style]')) as { paddingBottom: number; gap: number };
      const line = 18 * COMPARE_TEXT_SCALE;
      // From the bottom: a place with a note of five lines, the climb and the climber.
      const under = names.bottom + box.paddingBottom + 6 * line + (22 * COMPARE_TEXT_SCALE + 6) + 44 + 4 * box.gap;
      // A full list in German is four lines and its button.
      const { paddingTop, paddingBottom } = styleOf(
        screen.getByRole('button', { name: 'See list' }).parentElement,
      ) as Record<string, number>;
      const CLOSE = 44;
      expect(SE[0].height - under - (paddingTop + 5 * line + paddingBottom)).toBeGreaterThan(top + CLOSE);
    });
  });
});

describe('the filled button of the rail', () => {
  const button = (key: string, more: Partial<RailButton> = {}): RailButton => ({
    key,
    icon: 'compare',
    label: key,
    onPress: () => {},
    ...more,
  });
  const circles = () =>
    [...document.querySelectorAll('[data-style]')].map(styleOf).filter(({ borderRadius }) => borderRadius === 22);

  it('is for that button only', () => {
    render(<VideoRail buttons={[button('like'), button('climb later', { prominent: true })]} />);
    expect(circles()).toHaveLength(1);
    expect(circles()[0]).toMatchObject({ width: 44, height: 44 });
  });

  it('is never red, which is what the heart is once it is on', () => {
    const on = { selected: true };
    render(
      <VideoRail
        buttons={[
          button('like', { ...on, icon: 'favorite.fill' }),
          button('climb later', { ...on, icon: 'saved.fill', prominent: true }),
        ]}
      />,
    );
    const colour = (name: string) => screen.getByTestId(name).getAttribute('data-color');
    expect(colour('saved.fill')).toBe('#FFFFFF');
    expect(colour('favorite.fill')).not.toBe('#FFFFFF');
  });

  it('has the word that is drawn below, and another one for a screen reader', () => {
    render(<VideoRail buttons={[button('Later', { spoken: 'Climb later' })]} />);
    expect(screen.getByRole('button', { name: 'Climb later' }).textContent).toBe('Later');
  });

  it('fits a small phone at large text with four buttons and the picture between ⋯ and the scrubber, and stands beside the video on an iPad', () => {
    const IPAD = [
      { width: 1024, height: 1366 },
      { top: 24, bottom: 20, left: 0, right: 0 },
    ] as const;
    // Like, Comments and Compare at 56, the filled one at 66 with 8 above it, the picture at 52, and 4 between them. The
    // words under the buttons grow to 1.2 and no further, and only under the filled one is there no room for that.
    const tall = 3 * 56 + 8 + 66 + 52 + 4 * 4;
    const small = pageLayout(...SE, null);
    expect(small.rail.width).toBe(RAIL_WIDTH);
    expect(SE[0].height - small.rail.bottom - tall).toBeGreaterThan(small.top + 44);
    const wide = pageLayout(...IPAD, null);
    expect(wide.rail.left).toBeGreaterThanOrEqual(wide.video.left + wide.video.width);
  });
});
