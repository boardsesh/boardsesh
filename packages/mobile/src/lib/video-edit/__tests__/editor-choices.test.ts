import { afterEach, describe, expect, it, vi } from 'vitest';

const { settings } = vi.hoisted(() => ({ settings: { stored: null as unknown } }));
vi.mock('../../../settings', () => ({ useSetting: () => [settings.stored, () => {}] }));
vi.mock('../../../settings/hooks', () => ({
  subscribeSettings: () => () => {},
  getSetting: () => settings.stored,
  setSetting: () => {},
}));

import { EDITOR_TABS, isOnlyForInstagram, shownTabs } from '../editor-tabs';
import { firstStickers, sanitiseFirstSticker, stickerChoiceOf } from '../first-sticker';

describe('the tabs of the editor', () => {
  const { defaults } = EDITOR_TABS;

  it('are all there in a build that can draw, and only what works in one that can not', () => {
    expect(shownTabs(defaults, true)).toEqual(['trim', 'stickers', 'text', 'layout', 'cover']);
    expect(shownTabs(defaults, false)).toEqual(['trim', 'cover']);
    expect(shownTabs(defaults, true).filter(isOnlyForInstagram)).toEqual(['stickers', 'text', 'layout']);
  });

  it('keep the order the climber gave them, without the hidden ones', () => {
    const layout = {
      order: ['cover', 'stickers', 'trim', 'text', 'layout'] as const,
      visible: { ...defaults.visible, trim: false },
    };
    expect(shownTabs(layout, true)).toEqual(['cover', 'stickers', 'text', 'layout']);
    expect(shownTabs(layout, false)).toEqual(['cover']);
    const none = { trim: false, stickers: false, text: false, layout: false, cover: false };
    expect(shownTabs({ ...layout, visible: none }, true)).toEqual([]);
  });
});

describe('the first sticker', () => {
  const kinds = (...given: Parameters<typeof firstStickers>) => firstStickers(...given).map(({ kind }) => kind);

  it('is the board, the name and grade, or nothing', () => {
    const can = { canDraw: true, hasBoard: true };
    expect([kinds('board', can), kinds('nameGrade', can), kinds('none', can)]).toEqual([['board'], ['nameGrade'], []]);
  });

  it('is never a board of someone’s own wall', () => {
    expect(kinds('board', { canDraw: true, hasBoard: false })).toEqual([]);
    expect(kinds('nameGrade', { canDraw: true, hasBoard: false })).toEqual(['nameGrade']);
  });

  it('is never there in a build that could not show it or take it off', () => {
    expect(kinds('board', { canDraw: false, hasBoard: true })).toEqual([]);
  });

  it('goes to Instagram by the name it has there', () => {
    expect((['board', 'nameGrade', 'none', 'nothing', 'drawn'] as const).map(stickerChoiceOf)).toEqual([
      'beta',
      'text',
      'none',
      'none',
      'none',
    ]);
  });

  it('is the board again for something a later version stored', () => {
    expect([sanitiseFirstSticker('none'), sanitiseFirstSticker('confetti'), sanitiseFirstSticker(undefined)]).toEqual([
      'none',
      'board',
      'board',
    ]);
  });
});

describe('whether this build can draw on a video', () => {
  afterEach(() => vi.resetModules());
  const ask = async (cutter: Record<string, unknown>) => {
    vi.doMock('../../../../modules/video-cut/src', () => cutter);
    return (await import('../exporter')).canDrawOnVideo();
  };

  it.each([
    ['an app from before the exporter', { cutVideo: () => {} }, false],
    ['new code on a binary without it', { isVideoEditAvailable: () => false }, false],
    ['a store build that has it', { isVideoEditAvailable: () => true }, true],
  ])('%s', async (_what, cutter, can) => {
    expect(await ask(cutter)).toBe(can);
  });
});
