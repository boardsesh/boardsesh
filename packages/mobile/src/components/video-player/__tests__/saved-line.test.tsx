// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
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
import { pageLayout, RAIL_WIDTH } from '../page-layout';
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

  it('takes the place of the board, and leaves nothing empty there that would move the names', () => {
    const { rerender } = render(page(null));
    const before = rows();
    expect(before.slice(-1)).toEqual(['Kilter']);
    rerender(page(SAVED));
    expect(rows().slice(-1)).toEqual(['Saved· See list']);
    expect(rows()).toHaveLength(before.length);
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
