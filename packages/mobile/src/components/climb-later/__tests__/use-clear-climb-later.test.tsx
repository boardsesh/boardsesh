// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  showToast: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}(${options.count})`),
  }),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../lib/climb-later/climb-later-session', () => ({ clearClimbLater: mocks.clear }));

import { useClearClimbLater } from '../use-clear-climb-later';

const WORDS = 'library.smart.climbLater.clear';

const save = (climbUuid: string, canonicalUuid?: string): ClimbLaterSave => ({
  boardType: 'kilter',
  climbUuid,
  angle: 40,
  isMirror: false,
  savedAt: '2026-12-01T10:00:00.000Z',
  canonicalUuid,
});

const OPEN = [save('one'), save('two'), save('three')];

/** `sent` is null when this phone cannot say. */
async function pressClear(open: ClimbLaterSave[], sent: ClimbLaterSave[] | null) {
  climbLaterStore.replaceAll(open, climbLaterStore.getWriteStamp(), sent ?? undefined);
  const { result } = renderHook(() => useClearClimbLater());
  await act(async () => result.current());
}

beforeEach(() => {
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.showToast.mockReset();
  mocks.clear.mockReset().mockResolvedValue('cleared');
  onlineManager.setOnline(true);
});
afterEach(() => {
  climbLaterStore.reset();
  onlineManager.setOnline(true);
});

describe('Clear list', () => {
  it('asks with the number of climbs, then clears and says so', async () => {
    await pressClear(OPEN, []);
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(3)`, message: `${WORDS}.message`, destructive: true }),
    );
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${WORDS}.done`, 'success');
  });

  it('names the climbs sent since, so its number adds up on a list that looks empty', async () => {
    await pressClear([], [save('one'), save('two'), save('three'), save('four')]);
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(4)`, message: `${WORDS}.messageWithSent(4)` }),
    );
  });

  it('counts a climb once when it is saved under two ids, and calls none of them sent', async () => {
    await pressClear([save('one'), save('one-old', 'one')], []);
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(1)`, message: `${WORDS}.message` }),
    );
    await pressClear([save('two')], [save('one'), save('one-old', 'one')]);
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(2)`, message: `${WORDS}.messageWithSent(1)` }),
    );
  });

  it('counts what the list shows when the phone cannot say, and names no number at none', async () => {
    await pressClear([save('one'), save('two')], null);
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(2)`, message: `${WORDS}.message` }),
    );
    await pressClear([], null);
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: `${WORDS}.titleUnknown` }));
  });

  it('never says the list is empty when a save may come back, and says nothing to another account', async () => {
    mocks.clear.mockResolvedValue('unfinished');
    await pressClear(OPEN, []);
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${WORDS}.unfinished`, 'error');
    mocks.showToast.mockReset();
    mocks.clear.mockResolvedValue('abandoned');
    await pressClear(OPEN, []);
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('does nothing when the climber backs out', async () => {
    mocks.confirm.mockResolvedValue(false);
    await pressClear(OPEN, []);
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('says it needs a connection before asking, with no signal', async () => {
    onlineManager.setOnline(false);
    await pressClear(OPEN, []);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${WORDS}.needsConnection`, 'error');
  });

  it('says the same when the signal goes while clearing, and something else when the server says no', async () => {
    mocks.clear.mockRejectedValue(new TypeError('Network request failed'));
    await pressClear(OPEN, []);
    expect(mocks.showToast).toHaveBeenLastCalledWith(`${WORDS}.needsConnection`, 'error');
    mocks.clear.mockRejectedValue(new Error('Internal server error'));
    await pressClear(OPEN, []);
    expect(mocks.showToast).toHaveBeenLastCalledWith(`${WORDS}.failed`, 'error');
  });
});
