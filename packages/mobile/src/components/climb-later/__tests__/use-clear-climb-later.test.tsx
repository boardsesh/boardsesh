// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';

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

async function pressClear(heldCount: number | null, shownCount: number) {
  const { result } = renderHook(() => useClearClimbLater(heldCount, shownCount));
  await act(async () => result.current());
}

beforeEach(() => {
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.showToast.mockReset();
  mocks.clear.mockReset().mockResolvedValue(undefined);
  onlineManager.setOnline(true);
});
afterEach(() => onlineManager.setOnline(true));

describe('Clear list', () => {
  it('asks with the number of climbs, then clears and says so', async () => {
    await pressClear(3, 3);
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(3)`, message: `${WORDS}.message`, destructive: true }),
    );
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${WORDS}.done`, 'success');
  });

  it('names the climbs sent since, so its number adds up on a list that looks empty', async () => {
    await pressClear(4, 0);
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(4)`, message: `${WORDS}.messageWithSent(4)` }),
    );
  });

  it('counts what the list shows when the phone cannot say, and names no number at none', async () => {
    await pressClear(null, 2);
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: `${WORDS}.title(2)`, message: `${WORDS}.message` }),
    );
    await pressClear(null, 0);
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: `${WORDS}.titleUnknown` }));
  });

  it('does nothing when the climber backs out', async () => {
    mocks.confirm.mockResolvedValue(false);
    await pressClear(3, 3);
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('says it needs a connection before asking, with no signal', async () => {
    onlineManager.setOnline(false);
    await pressClear(3, 3);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${WORDS}.needsConnection`, 'error');
  });

  it('says the same when the signal goes while clearing, and something else when the server says no', async () => {
    mocks.clear.mockRejectedValue(new TypeError('Network request failed'));
    await pressClear(3, 3);
    expect(mocks.showToast).toHaveBeenLastCalledWith(`${WORDS}.needsConnection`, 'error');
    mocks.clear.mockRejectedValue(new Error('Internal server error'));
    await pressClear(3, 3);
    expect(mocks.showToast).toHaveBeenLastCalledWith(`${WORDS}.failed`, 'error');
  });
});
