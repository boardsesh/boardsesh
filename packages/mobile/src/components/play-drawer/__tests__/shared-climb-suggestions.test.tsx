// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimilarClimb } from '@boardsesh/shared-schema';
import { SharedClimbSuggestions } from '../SharedClimbSuggestions';
import { buildClimbStub, type RankedSimilarClimb } from '../similar-climbs-utils';

const state = vi.hoisted(() => ({
  candidates: undefined as SimilarClimb[] | undefined,
  holds: [] as number[],
}));
vi.mock('react-native', () => ({ View: ({ children }: { children: ReactNode }) => children }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-haptics', () => ({ selectionAsync: vi.fn() }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => children }));
vi.mock('../SimilarClimbsSection', () => ({
  SimilarClimbCards: ({ ranked, onPress }: { ranked: RankedSimilarClimb[]; onPress: (climb: SimilarClimb) => void }) =>
    ranked.map(({ climb }) => createElement('button', { key: climb.uuid, onClick: () => onPress(climb) }, climb.name)),
}));
vi.mock('../../../lib/graphql/hooks/use-shared-climb-suggestions', () => ({
  useSharedClimbSuggestions: () => state.candidates,
}));
// Exercise the real shared fit rules, including the available placements.
vi.mock('../../../lib/playlists/playlist-climb-render-board', () => ({
  getPlaylistRenderBoardTarget: () => ({
    board_name: 'kilter',
    layout_id: 8,
    size_id: 7,
    set_ids: [1],
    holdsData: state.holds.map((id) => ({ id })),
  }),
}));

const activeBoard = { boardName: 'kilter', layoutId: 8, sizeId: 7, setIds: '1', angle: 40 };
const short: SimilarClimb = {
  uuid: 'short',
  name: 'Found in Ikea 7x10',
  setterUsername: 'setter',
  angle: 35,
  layoutId: 8,
  frames: 'p1r12p2r13p3r14',
  difficultyName: 'V5',
  compatibleSizeIds: [7],
  similarity: 0.75,
  sharedHoldCount: 3,
  targetHoldCount: 4,
  candidateHoldCount: 3,
};
const climb = {
  ...buildClimbStub(short, 'kilter'),
  uuid: 'original',
  name: 'Found In Ikea',
  frames: 'p1r12p2r13p3r13p4r14',
  compatibleSizeIds: [10],
};
const onSelect = vi.fn();
const props = { climb, activeBoard, onSelect };

beforeEach(() => {
  state.candidates = [short];
  state.holds = [1, 2, 3];
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SharedClimbSuggestions', () => {
  it('prioritises related names and the same setter among hold matches, then other close climbs', () => {
    state.candidates = [
      { ...short, uuid: 'other', name: 'Other', similarity: 0.8 },
      { ...short, uuid: 'version', name: 'Found In Ikea (Short)', setterUsername: 'another', similarity: 0.9 },
      short,
      { ...short, uuid: 'unrelated', name: 'Short', sharedHoldCount: 0, similarity: 0 },
      { ...short, uuid: 'nameOnly', similarity: 0.1 },
    ];
    const { getAllByRole } = render(createElement(SharedClimbSuggestions, props));
    expect(getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Found in Ikea 7x10',
      'Found In Ikea (Short)',
      'Other',
    ]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('hides the entire strip when no match fits the actual layout, size and installed holds', () => {
    state.candidates = [
      { ...short, uuid: climb.uuid },
      { ...short, uuid: 'other-layout', layoutId: 9 },
      { ...short, uuid: 'too-tall', compatibleSizeIds: [10] },
      { ...short, uuid: 'missing-set', frames: 'p1r12p2r13p5r14' },
      { ...short, uuid: 'empty', frames: null },
    ];
    const { container, rerender } = render(createElement(SharedClimbSuggestions, props));
    expect(container.textContent).toBe('');
    state.candidates = undefined;
    rerender(createElement(SharedClimbSuggestions, props));
    expect(container.textContent).toBe('');
  });

  it('opens the selected UUID at the active angle and rechecks the current placements on tap', () => {
    const { getByRole, rerender } = render(createElement(SharedClimbSuggestions, props));
    rerender(createElement(SharedClimbSuggestions, { ...props, activeBoard: { ...activeBoard, angle: 45 } }));
    const card = getByRole('button');
    state.holds = [1, 2];
    fireEvent.click(card);
    expect(onSelect).not.toHaveBeenCalled();
    state.holds = [1, 2, 3];
    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        uuid: short.uuid,
        frames: short.frames,
        boardType: 'kilter',
        angle: 45,
        difficulty: 'V5',
      }),
    );
  });
});
