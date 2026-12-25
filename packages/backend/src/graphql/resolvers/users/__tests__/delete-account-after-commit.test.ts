import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const steps = vi.hoisted(() => ({
  invalidateGymAndWallDirectories: vi.fn(),
  publishBoardQueuePreviewTombstoneForBoard: vi.fn(async (_boardId: number) => undefined),
  purgeDeletedSprayWallPhotos: vi.fn(async (_walls: { wallIds: number[] }) => undefined),
  removeAccountPictureWithoutJob: vi.fn(async (_userId: string) => undefined),
}));

vi.mock('../../../../lib/directory-revalidation', () => ({
  invalidateGymAndWallDirectories: steps.invalidateGymAndWallDirectories,
}));
vi.mock('../../../../services/board-queue-preview-tombstone', () => ({
  publishBoardQueuePreviewTombstoneForBoard: steps.publishBoardQueuePreviewTombstoneForBoard,
}));
vi.mock('../../board/spray-wall-moderation', () => ({
  purgeDeletedSprayWallPhotos: steps.purgeDeletedSprayWallPhotos,
}));
vi.mock('../../../../services/account-picture-removal', () => ({
  removeAccountPictureWithoutJob: steps.removeAccountPictureWithoutJob,
}));

const { logger } = await import('../../../../utils/logger');
const { finishAccountDeletion } = await import('../delete-account-after-commit');

const deleted = { userId: 'climber', previewBoardIds: [4, 5], deletedWallIds: [7], removePictureNow: false };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('finishAccountDeletion', () => {
  it('leaves the picture to the queued job', async () => {
    await finishAccountDeletion(deleted);

    expect(steps.invalidateGymAndWallDirectories).toHaveBeenCalledOnce();
    expect(steps.publishBoardQueuePreviewTombstoneForBoard.mock.calls).toEqual([[4], [5]]);
    expect(steps.purgeDeletedSprayWallPhotos).toHaveBeenCalledExactlyOnceWith({ wallIds: [7] });
    expect(steps.removeAccountPictureWithoutJob).not.toHaveBeenCalled();
  });

  it('removes the picture itself when the job could not be queued', async () => {
    await finishAccountDeletion({ ...deleted, removePictureNow: true });
    expect(steps.removeAccountPictureWithoutJob).toHaveBeenCalledExactlyOnceWith('climber');
  });

  // The picture step logs its own failure and never throws (account-picture-removal.test.ts).
  it('never fails the deletion: each step is tried and each failure is logged', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockReturnValue(logger);
    const warnLog = vi.spyOn(logger, 'warn').mockReturnValue(logger);
    const failure = new Error('synthetic failure');
    steps.publishBoardQueuePreviewTombstoneForBoard.mockRejectedValue(failure);
    steps.purgeDeletedSprayWallPhotos.mockRejectedValue(failure);

    await expect(finishAccountDeletion({ ...deleted, removePictureNow: true })).resolves.toBeUndefined();

    expect(steps.removeAccountPictureWithoutJob).toHaveBeenCalledOnce();
    expect(warnLog).toHaveBeenCalledOnce();
    expect(errorLog).toHaveBeenCalledTimes(2);
  });
});
