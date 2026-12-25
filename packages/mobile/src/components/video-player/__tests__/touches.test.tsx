// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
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
import { VideoNames, type VideoNamesProps } from '../VideoNames';
import { VideoRail } from '../VideoRail';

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

  it('is on the video between the buttons on the right', () => {
    const { container } = render(
      <VideoRail buttons={[{ key: 'compare', icon: 'compare', label: 'Compare', onPress: () => {} }]} />,
    );
    expect(styleOf(container.firstElementChild).pointerEvents).toBe('box-none');
    expect(takesTouch(screen.getByText('Compare'), container)).toBe(true);
  });
});
