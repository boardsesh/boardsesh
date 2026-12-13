// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Where the creator's My climbs shelf goes: a draft tap swaps the editor onto
// that draft in place (settling the climb on screen first), and "See all in My
// climbs" leaves for the full list.

const state = vi.hoisted(() => ({
  setParams: vi.fn(),
  track: vi.fn(),
  navState: undefined as unknown,
}));

vi.mock('expo-router', () => ({
  useRouter: () => ({ setParams: state.setParams }),
  useNavigation: () => ({ getState: () => state.navState }),
}));
vi.mock('../../../lib/analytics', () => ({ track: state.track }));
// The board choice itself is pinned in creator-draft-board.test.ts; here a
// climb names the board it should open on.
vi.mock('../creator-draft-board', () => ({
  creatorDraftEditBoard: (climb: { opensOn?: unknown }, board: unknown) => climb.opensOn ?? board,
}));

import { useCreatorDraftSwitch } from '../use-creator-draft-switch';
import type { CreateClimbCloseSummary } from '../use-create-climb-screen';
import type { CreatorMyClimbsEntry } from '../use-creator-my-climbs';

const BOARD = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };

const BLANK_CLIMB_PARAMS = {
  boardName: 'kilter',
  layoutId: '1',
  sizeId: '10',
  setIds: '1,2',
  angle: '40',
  forkFrames: undefined,
  forkName: undefined,
  forkDescription: undefined,
  forkCharacteristics: undefined,
  forkParentUuid: undefined,
};

const prepareClose = vi.fn<() => CreateClimbCloseSummary>();
const trackClosed = vi.fn();
const leaveEditor = vi.fn();
const openMyDrafts = vi.fn();
const showCloseNotice = vi.fn();
const onStepToBoard = vi.fn();

function renderSwitch() {
  return renderHook(() =>
    useCreatorDraftSwitch({
      board: BOARD,
      activeBoard: null,
      prepareClose,
      trackClosed,
      leaveEditor,
      openMyDrafts,
      showCloseNotice,
      onStepToBoard,
    }),
  ).result;
}

function open(entry: unknown) {
  const result = renderSwitch();
  act(() => result.current.handleOpenDraft(entry as CreatorMyClimbsEntry));
}

const phoneDraft = (board: typeof BOARD) => ({
  kind: 'phone',
  key: 'phone:k',
  draft: { boardKey: 'k', board, draft: {} },
});

beforeEach(() => {
  vi.clearAllMocks();
  state.navState = undefined;
  prepareClose.mockReturnValue({ outcome: 'draft', holdCount: 3, climbUuid: 'climb-1', notice: 'drafts' });
});

describe('opening a draft from the shelf', () => {
  it('settles the climb on screen, closes it with its outcome, then opens the draft in place', () => {
    open({ kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1', boardType: 'kilter' } });
    expect(prepareClose.mock.invocationCallOrder[0]).toBeLessThan(state.setParams.mock.invocationCallOrder[0]);
    expect(trackClosed).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'draft', holdCount: 3 }));
    expect(trackClosed.mock.invocationCallOrder[0]).toBeLessThan(state.track.mock.invocationCallOrder[0]);
    expect(onStepToBoard).toHaveBeenCalledTimes(1);
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      editClimbUuid: 'draft-1',
      source: 'draft',
      draftOpen: expect.any(String),
    });
    // Not a close: the editor stays up and says nothing.
    expect(leaveEditor).not.toHaveBeenCalled();
    expect(showCloseNotice).not.toHaveBeenCalled();
    expect(state.track).toHaveBeenCalledWith('Climb Draft Opened', {
      source: 'creator_my_climbs',
      boardType: 'kilter',
      draftAgeDays: null,
      crossBoard: true,
    });
  });

  it('opens a draft from another board on that board and angle', () => {
    const opensOn = { boardName: 'tension', layoutId: 9, sizeId: 3, setIds: '8,9', angle: 25 };
    open({ kind: 'account', key: 'account:draft-2', climb: { uuid: 'draft-2', boardType: 'tension', opensOn } });
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      boardName: 'tension',
      layoutId: '9',
      sizeId: '3',
      setIds: '8,9',
      angle: '25',
      editClimbUuid: 'draft-2',
      source: 'draft',
      draftOpen: expect.any(String),
    });
  });

  it('opens a phone-only draft on the angle it was painted at', () => {
    open(phoneDraft({ ...BOARD, angle: 25 }));
    expect(prepareClose).toHaveBeenCalledOnce();
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      angle: '25',
      editClimbUuid: undefined,
      source: 'draft',
      // A fresh token each open, so the route remounts the editor even when
      // only the angle changed and the draft restores from its slot.
      draftOpen: expect.any(String),
    });
  });

  it('opens a phone-only draft left on another board on that board', () => {
    open(phoneDraft({ boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8', angle: 35 }));
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      boardName: 'tension',
      layoutId: '9',
      sizeId: '1',
      setIds: '8',
      angle: '35',
      editClimbUuid: undefined,
      source: 'draft',
      draftOpen: expect.any(String),
    });
    expect(state.track).toHaveBeenCalledWith('Climb Draft Opened', {
      source: 'creator_my_climbs',
      boardType: 'tension',
      draftAgeDays: null,
      crossBoard: true,
    });
  });

  it('gives every draft open its own token', () => {
    const result = renderSwitch();
    const entry = phoneDraft({ ...BOARD, angle: 25 }) as unknown as CreatorMyClimbsEntry;
    act(() => result.current.handleOpenDraft(entry));
    act(() => result.current.handleOpenDraft(entry));
    const tokens = state.setParams.mock.calls.map((call) => (call[0] as { draftOpen?: string }).draftOpen);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);
  });
});

describe('See all in My climbs', () => {
  it('leaves the way the X does, then opens My climbs on Drafts without a toast', () => {
    const result = renderSwitch();
    act(() => result.current.handleSeeAllDrafts());
    expect(prepareClose).toHaveBeenCalledOnce();
    expect(trackClosed).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'draft', holdCount: 3 }));
    expect(leaveEditor).toHaveBeenCalledOnce();
    expect(openMyDrafts).toHaveBeenCalledWith();
    expect(showCloseNotice).not.toHaveBeenCalled();
  });

  it('goes back to My climbs when the creator was opened from it, instead of stacking another', () => {
    const myClimbs = { name: 'smart/[type]', params: { type: 'CREATED_CLIMBS' } };
    const discover = { name: 'discover', state: { index: 1, routes: [{ name: 'index' }, myClimbs] } };
    state.navState = {
      index: 1,
      routes: [{ name: '(tabs)', state: { index: 0, routes: [discover] } }, { name: 'create-climb' }],
    };
    const result = renderSwitch();
    act(() => result.current.handleSeeAllDrafts());
    expect(leaveEditor).toHaveBeenCalledOnce();
    expect(openMyDrafts).not.toHaveBeenCalled();
    expect(trackClosed).toHaveBeenCalledOnce();
  });

  it('still says a climb was kept on this phone, which My climbs cannot list', () => {
    prepareClose.mockReturnValue({ outcome: 'local_only', holdCount: 3, climbUuid: null, notice: 'phone' });
    const result = renderSwitch();
    act(() => result.current.handleSeeAllDrafts());
    expect(showCloseNotice).toHaveBeenCalledWith('phone', null);
  });
});
