// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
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
import { pageLayout, RAIL_WIDTH } from '../page-layout';
import type { SavedLineProps } from '../SavedLine';
import { VideoNames } from '../VideoNames';
import { VideoRail, type RailButton } from '../VideoRail';

const names = (saved: SavedLineProps | null) =>
  render(
    <VideoNames
      name="Morgan"
      face={{ name: 'Morgan', avatarUrl: null }}
      climbName="Left Hand First"
      climbLine="V6 · 40°"
      onOpenClimb={() => {}}
      place="Kilter"
      line="Posting"
      note="Almost there"
      saved={saved}
    />,
  );

afterEach(cleanup);

describe('the line of a save', () => {
  it('leaves the finger to the video everywhere but on its button', () => {
    names({ words: 'Saved', action: { label: 'See list', onPress: () => {} } });
    const button = screen.getByRole('button', { name: 'See list' });
    expect(styleOf(button.parentElement).pointerEvents).toBe('box-none');
    expect(styleOf(screen.getByText('Saved ·').parentElement).pointerEvents).toBe('none');
    // Nothing around the button takes its touch away.
    for (let each = button.parentElement; each?.hasAttribute('data-style'); each = each.parentElement) {
      expect(styleOf(each).pointerEvents).toBe('box-none');
    }
  });

  it('takes the place of everything else that is said there, and gives it back', () => {
    const { rerender } = names({ words: 'Saved', action: null });
    expect(document.body.textContent).toBe('MorganLeft Hand FirstV6 · 40°Saved');
    rerender(<></>);
    names(null);
    expect(document.body.textContent).toBe('MorganLeft Hand FirstV6 · 40°PostingAlmost there');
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
