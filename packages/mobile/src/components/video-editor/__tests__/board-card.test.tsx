// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Drawn = { size: { width: number; height: number }; isFullSize?: boolean };
const { phone } = vi.hoisted(() => ({ phone: { drawn: [] as Drawn[] } }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../highlight-share/HighlightBoardThumbnail', () => ({
  HighlightBoardThumbnail: (drawn: Drawn) => {
    phone.drawn.push(drawn);
    return <i data-testid="board-art" />;
  },
}));

import { DESIGN_FRAME, newSticker, type Sticker } from '@boardsesh/video-edit';
import type { ClimbHighlight } from '../../../lib/climb-share-target';
import { styleOf } from '../../video-post/__tests__/fake-native';
import { StickerArt } from '../StickerArt';

const BOARD = newSticker('board', { kind: 'board' });
const FIRST = { ...BOARD, content: { ...BOARD.content, show: 'before' } } as Sticker;
const highlight = (board: Partial<ClimbHighlight>) =>
  ({ kind: 'climb', id: 'abc', angle: 40, ...board }) as ClimbHighlight;
const KILTER = highlight({ boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' });
const MINI_MOON = highlight({ boardType: 'moonboard', layoutId: 2, sizeId: 1, setIds: '2' });
const draw = (sticker: Sticker, target: ClimbHighlight | null) =>
  render(
    <StickerArt
      sticker={sticker}
      climb={{ name: 'Floats Your Boat', line: 'V3 · 40°', board: target && { highlight: target, frames: 'p1r12' } }}
    />,
  );

beforeEach(() => void (phone.drawn = []));
afterEach(cleanup);

describe('the board before the video', () => {
  it.each([
    ['Kilter', KILTER],
    ['MoonBoard', MINI_MOON],
  ])('fills the screen with all of a %s, clear of what Reels draws', (_name, target) => {
    const { container } = draw(FIRST, target);
    const card = styleOf(container.firstElementChild);
    expect(card).toMatchObject(DESIGN_FRAME);
    const [{ size, isFullSize }] = phone.drawn;
    expect(isFullSize).toBe(true);
    // As large as the room allows one way, and never past it the other.
    expect(size.width === 500 || size.height === 472).toBe(true);
    expect(size.width).toBeLessThanOrEqual(500);
    // With two lines of name and the grade it still ends where Reels starts to draw.
    const words = 2 * 41 + 34 + 2 * 16;
    expect(size.height + words + Number(card.paddingTop) + Number(card.paddingBottom)).toBeLessThanOrEqual(960);
    expect(size.height).toBeGreaterThan(300);
  });

  it('has the name above the board and the grade below it, so nothing is over the climb', () => {
    const { container } = draw(FIRST, KILTER);
    const inOrder = [...(container.firstElementChild?.children ?? [])];
    expect(inOrder.map(({ textContent }) => textContent)).toEqual(['Floats Your Boat', '', 'V3 · 40°']);
    expect(inOrder[1]).toBe(screen.getByTestId('board-art'));
  });

  it('is the small sticker again on the video', () => {
    draw(BOARD, KILTER);
    expect(phone.drawn).toMatchObject([{ size: { width: 132, height: 148 } }]);
    expect(phone.drawn[0].isFullSize).toBeUndefined();
  });
});
