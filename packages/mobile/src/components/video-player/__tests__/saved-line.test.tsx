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

import { styleOf } from '../../video-post/__tests__/fake-native';
import { pageLayout, RAIL_WIDTH, UNDER_NAMES } from '../page-layout';
import type { SavedLineProps } from '../SavedLine';
import { VideoNames } from '../VideoNames';
import { VideoRail, type RailButton } from '../VideoRail';

type Glyph = { name?: string; color?: string };
type Pressed = { accessibilityLabel?: string; hitSlop?: object; children?: ReactNode };
const page = (saved: SavedLineProps | null, own: { line?: string; note?: string } = {}) => (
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
/** The boxes on the page under the names, from the top. */
const rows = () => [...(document.querySelector('[data-style]')?.children ?? [])].map((each) => each.textContent);

afterEach(cleanup);

describe('the line of a save', () => {
  it('leaves the finger to the video everywhere but on its button', () => {
    render(page(SAVED));
    const button = screen.getByRole('button', { name: 'See list' });
    expect(styleOf(button.parentElement).pointerEvents).toBe('box-none');
    expect(styleOf(screen.getByText('Saved').parentElement).pointerEvents).toBe('none');
    // Nothing around the button takes its touch away.
    for (let each = button.parentElement; each?.hasAttribute('data-style'); each = each.parentElement) {
      expect(styleOf(each).pointerEvents).toBe('box-none');
    }
  });

  it('gives See list the 44 points of a finger, inside the box it is in', () => {
    render(page(SAVED));
    const button = screen.getByRole('button', { name: 'See list' });
    const { top, bottom } = JSON.parse(button.getAttribute('data-slop') ?? '{}');
    const FOOTNOTE = 18;
    expect(top + FOOTNOTE + bottom).toBeGreaterThanOrEqual(44);
    // Android hears nothing outside of that box.
    const { paddingTop, paddingBottom } = styleOf(button.parentElement);
    expect([paddingTop, paddingBottom]).toEqual([top, bottom]);
  });

  it('comes under the board, which stays, and leaves nothing empty there when it goes', () => {
    const { rerender } = render(page(null));
    const before = rows();
    expect(before.slice(-1)).toEqual(['Kilter']);
    rerender(page(SAVED));
    expect(rows()).toEqual([...before, 'Saved· See list']);
    rerender(page(null));
    expect(rows()).toEqual(before);
  });

  it('is white with a warning in front when it did not work, and its button starts without a dot', () => {
    render(page({ ...SAVED, words: 'The list is full.', isWrong: true }));
    const words = screen.getByText('The list is full.');
    const warning = screen.getByTestId('warning');
    expect([words, warning].map((each) => each.getAttribute('data-color'))).toEqual(['#FFFFFF', '#FFFFFF']);
    expect(warning.compareDocumentPosition(words)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole('button', { name: 'See list' }).textContent).toBe('See list');
    cleanup();
    render(page(SAVED));
    expect(screen.queryByTestId('warning')).toBeNull();
  });

  describe('the plate of one that did not work', () => {
    const wrong = { ...SAVED, words: 'The list is full.', isWrong: true };
    const plate = () => screen.getByTestId('saved-line-plate');
    const SE = pageLayout({ width: 375, height: 667 }, { top: 20, bottom: 0, left: 0, right: 0 }, null);

    it('is there for a problem only', () => {
      const { rerender } = render(page(SAVED));
      expect(screen.queryByTestId('saved-line-plate')).toBeNull();
      rerender(page({ ...wrong, action: null }));
      expect(plate()).toBeTruthy();
      rerender(page(wrong));
      expect(plate()).toBeTruthy();
    });

    it('is behind the words, as wide as they are, and moves nothing', () => {
      render(page(wrong));
      expect(plate().compareDocumentPosition(screen.getByText('The list is full.'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(styleOf(plate())).toMatchObject({ position: 'absolute', pointerEvents: 'none' });
      const { alignSelf, ...line } = styleOf(plate().parentElement);
      expect(alignSelf).toBe('flex-start');
      cleanup();
      render(page(SAVED));
      expect(line).toEqual(styleOf(screen.getByRole('button', { name: 'See list' }).parentElement));
    });

    it('stays off the climb above it, the rail and the scrubber', () => {
      render(page(wrong));
      const { top, bottom, left, right } = styleOf(plate()) as Record<string, number>;
      const { paddingTop, paddingBottom } = styleOf(plate().parentElement) as Record<string, number>;
      const { gap } = styleOf(document.querySelector('[data-style]')) as Record<string, number>;
      const around = paddingTop - top;
      expect([paddingBottom - bottom, -left, -right]).toEqual([around, around, around]);
      expect(around).toBeGreaterThan(0);
      expect(around).toBeLessThanOrEqual(gap);
      expect(SE.names.left + SE.names.width + around).toBeLessThan(SE.rail.left);
      // Under the names is what the scrubber leaves free.
      expect(around).toBeLessThan(UNDER_NAMES);
    });

    it('makes white words readable on a white wall, at the top line of the longest text on a small phone', () => {
      render(page(wrong));
      const [, grey, , , alpha] = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(
        String(styleOf(plate()).backgroundColor),
      ) as unknown as string[];
      // Four lines of 18 in German, 53 above the end of a fade that is 219 high and 0.65 black there.
      const wall = 255 * (1 - 0.65 * (1 - (53 + 4 * 18) / 219));
      const behind = (Number(grey) * Number(alpha) + wall * (1 - Number(alpha))) / 255;
      const luminance = ((behind + 0.055) / 1.055) ** 2.4;
      expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('comes under how their own video is doing, which stays', () => {
    render(page(SAVED, { line: 'Posting', note: 'Almost there' }));
    expect(rows().slice(-2)).toEqual(['PostingAlmost there', 'Saved· See list']);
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

  it('has the word that is drawn below, and another one for a screen reader', () => {
    render(<VideoRail buttons={[button('Later', { spoken: 'Climb later' })]} />);
    expect(screen.getByRole('button', { name: 'Climb later' }).textContent).toBe('Later');
  });

  it('fits a small phone with four buttons and the picture above the scrubber, and stands beside the video on an iPad', () => {
    const SE = [
      { width: 375, height: 667 },
      { top: 20, bottom: 0, left: 0, right: 0 },
    ] as const;
    const IPAD = [
      { width: 1024, height: 1366 },
      { top: 24, bottom: 20, left: 0, right: 0 },
    ] as const;
    // Like, Comments and Compare at 56, the filled one at 62 with 8 above it, the picture at 52, and 4 between them.
    const tall = 3 * 56 + 8 + 62 + 52 + 4 * 4;
    const small = pageLayout(...SE, null);
    expect(small.rail.width).toBe(RAIL_WIDTH);
    expect(SE[0].height - small.rail.bottom - tall).toBeGreaterThan(small.top + 44);
    const wide = pageLayout(...IPAD, null);
    expect(wide.rail.left).toBeGreaterThanOrEqual(wide.video.left + wide.video.width);
  });
});
