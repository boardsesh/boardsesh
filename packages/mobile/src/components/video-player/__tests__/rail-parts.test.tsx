// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../VideoRail', () => ({
  VideoRail: ({ buttons }: { buttons: { key: string }[] }) => buttons.map(({ key }) => key).join(' '),
}));

import { RAIL_BUTTONS, type RailButtonId } from '../../../lib/video-rail';
import type { CompareMenuAction } from '../../video-compare/CompareTopBar';
import { railParts, type RailButtons } from '../rail-parts';

const onSelect = () => {};
const MENU: CompareMenuAction[] = [
  { label: 'Morgan’s profile', onSelect },
  { label: 'Report video', dividerBefore: true, onSelect },
];
const onPress = vi.fn();
const BUTTONS: RailButtons = {
  like: { key: 'like', icon: 'favorite', label: 'Like', spoken: 'Like, 0 likes', selected: false, onPress },
  comments: { key: 'comments', icon: 'comment', label: 'Comments', spoken: '3 comments', count: 3, onPress },
  compare: { key: 'compare', icon: 'compare', label: 'Compare', onPress },
  climbLater: null,
  climb: <i />,
};
const parts = (hidden: RailButtonId[], menu = MENU) => {
  const { order, visible } = RAIL_BUTTONS.defaults;
  const layout = { order, visible: { ...visible, ...Object.fromEntries(hidden.map((id) => [id, false])) } };
  const { rail, ...others } = railParts(layout, { comments: true, compare: true, climbLater: true }, BUTTONS, menu);
  return { ...others, rail: render(<>{rail}</>).container.textContent };
};

afterEach(cleanup);

describe('what a climber chose for the rail, on one video', () => {
  it('is the same ⋯ as before while nothing is hidden', () => {
    const { rail, menu, isRailHidden } = parts([]);
    expect([rail, isRailHidden]).toEqual(['like comments compare climb', false]);
    expect(menu).toBe(MENU);
  });

  it('puts what is hidden above the rest of ⋯, with a line between them', () => {
    const { rail, menu } = parts(['like', 'comments', 'climb']);
    expect(rail).toBe('compare');
    expect(menu).toEqual([
      { label: 'Like', systemIcon: 'heart', onSelect: onPress },
      { label: '3 comments', systemIcon: 'bubble.left', onSelect: onPress },
      { ...MENU[0], dividerBefore: true },
      MENU[1],
    ]);
  });

  it('does there what a button has for ⋯, when that is not the same as on the rail', () => {
    const onMenuPress = vi.fn();
    const like = { ...BUTTONS.like, onMenuPress } as RailButtons['like'];
    const { defaults } = RAIL_BUTTONS;
    const layout = { ...defaults, visible: { ...defaults.visible, like: false } };
    const { menu } = railParts(layout, { comments: true, compare: true, climbLater: true }, { ...BUTTONS, like }, []);
    expect(menu.map(({ onSelect: does }) => does)).toEqual([onMenuPress]);
  });

  it('has no line where ⋯ has nothing else', () => {
    expect(parts(['compare'], []).menu).toEqual([
      { label: 'Compare', systemIcon: 'rectangle.split.2x1', onSelect: onPress },
    ]);
  });
});
