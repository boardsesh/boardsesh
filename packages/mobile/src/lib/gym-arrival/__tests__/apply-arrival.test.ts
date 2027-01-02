import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const phone = vi.hoisted(() => ({ isWriting: false, generation: 0, angle: async () => 40 }));
vi.mock('../../graphql/use-active-board', () => ({
  hasPendingActiveBoardWrites: () => phone.isWriting,
  getActiveBoardWriteGeneration: () => phone.generation,
}));
vi.mock('../../boards/board-angle-store', () => ({ resolveBoardAngle: () => phone.angle() }));

import { applyArrivalBoard } from '../apply-arrival';
import { GYM_B, testBoard } from './arrival-test-boards';

const board = testBoard('b1', GYM_B, { angle: 20 });
const mayWrite = vi.fn<() => boolean>();
const write = vi.fn<(written: UserBoard, isStillAllowed: () => boolean) => Promise<boolean>>();
const apply = () => applyArrivalBoard({ board, mayWrite, write });

beforeEach(() => {
  Object.assign(phone, { isWriting: false, generation: 0, angle: async () => 40 });
  mayWrite.mockReset().mockReturnValue(true);
  write.mockReset().mockResolvedValue(true);
});

describe('putting the climber on the board', () => {
  it('sets it at the angle this phone last had it, and hands on the check for while it is written', async () => {
    expect(await apply()).toBe(true);
    expect(write).toHaveBeenCalledExactlyOnceWith({ ...board, angle: 40 }, mayWrite);
  });

  it('says so when the write was called off', async () => {
    write.mockResolvedValue(false);
    expect(await apply()).toBe(false);
  });

  it.each([
    ['another pick or a session join is on its way', () => void (phone.isWriting = true)],
    ['they may not be moved', () => void mayWrite.mockReturnValue(false)],
  ])('writes nothing when %s', async (_why, change) => {
    change();
    expect(await apply()).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['another board was picked', () => void (phone.generation += 1)],
    ['a session started', () => void mayWrite.mockReturnValue(false)],
  ])('writes nothing when %s while the angle was read', async (_why, change) => {
    phone.angle = async () => {
      change();
      return 40;
    };
    expect(await apply()).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });
});
