import { describe, expect, it, vi } from 'vitest';
import { runExplicitUpdateCheck } from '../launch-update-explicit-check';

describe('runExplicitUpdateCheck', () => {
  function checkDeps(
    check: { isAvailable: boolean; isRollBackToEmbedded: boolean },
    fetched: { isNew: boolean; isRollBackToEmbedded: boolean; manifest?: { id?: string } } = {
      isNew: true,
      isRollBackToEmbedded: false,
      manifest: { id: 'fetched-update' },
    },
  ) {
    return {
      checkForUpdate: vi.fn().mockResolvedValue(check),
      fetchUpdate: vi.fn().mockResolvedValue(fetched),
      isEmbeddedLaunch: true,
    };
  }

  it('checks, then fetches what the check found', async () => {
    const deps = checkDeps({ isAvailable: true, isRollBackToEmbedded: false });

    await expect(runExplicitUpdateCheck(deps)).resolves.toEqual({ status: 'fetched', updateId: 'fetched-update' });
    expect(deps.fetchUpdate).toHaveBeenCalledOnce();
  });

  it('does not fetch when the server has nothing newer', async () => {
    const deps = checkDeps({ isAvailable: false, isRollBackToEmbedded: false });

    await expect(runExplicitUpdateCheck(deps)).resolves.toEqual({ status: 'nothing' });
    expect(deps.fetchUpdate).not.toHaveBeenCalled();
  });

  it('treats a rollback directive as nothing while the embedded bundle is running', async () => {
    const deps = checkDeps(
      { isAvailable: false, isRollBackToEmbedded: true },
      { isNew: false, isRollBackToEmbedded: true },
    );

    await expect(runExplicitUpdateCheck(deps)).resolves.toEqual({ status: 'nothing' });
    await expect(runExplicitUpdateCheck({ ...deps, isEmbeddedLaunch: false })).resolves.toEqual({
      status: 'fetched',
      updateId: null,
    });
  });

  it('resolves failed, with the error, when the check or the fetch throws', async () => {
    const checkFailure = new Error('manifest request failed');
    const failingCheck = { ...checkDeps({ isAvailable: true, isRollBackToEmbedded: false }) };
    failingCheck.checkForUpdate.mockRejectedValueOnce(checkFailure);
    await expect(runExplicitUpdateCheck(failingCheck)).resolves.toEqual({ status: 'failed', error: checkFailure });

    const fetchFailure = new Error('asset download failed');
    const failingFetch = checkDeps({ isAvailable: true, isRollBackToEmbedded: false });
    failingFetch.fetchUpdate.mockRejectedValueOnce(fetchFailure);
    await expect(runExplicitUpdateCheck(failingFetch)).resolves.toEqual({ status: 'failed', error: fetchFailure });
  });
});
