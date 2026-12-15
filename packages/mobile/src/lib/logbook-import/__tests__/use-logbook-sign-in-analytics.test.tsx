// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  generation: 1,
  flagLive: true,
  requested: vi.fn(),
  linkSucceeded: vi.fn(),
  link: vi.fn(() => Promise.resolve({ state: 'pending' })),
  request: vi.fn(() => Promise.resolve({ state: 'pending' })),
  saveCredential: vi.fn(() => Promise.resolve()),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn(() => Promise.resolve()), setQueryData: vi.fn() }),
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => mocks.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === mocks.generation,
}));
vi.mock('../../integrations/save-board-credential', () => ({
  saveBoardCredential: mocks.saveCredential,
  failureReasonFor: () => 'unknown',
}));
vi.mock('../../integrations/board-account-query-keys', () => ({
  AURORA_CREDENTIALS_QUERY_KEY: ['aurora-credentials'],
  AURORA_UNSYNCED_QUERY_KEY: ['aurora-unsynced'],
}));
vi.mock('../../integrations/board-link-analytics', () => ({
  trackLinkStarted: vi.fn(),
  trackLinkSucceeded: mocks.linkSucceeded,
  trackLinkFailed: vi.fn(),
}));
vi.mock('../../moonboard-import/moonboard-import-api', () => ({
  linkMoonBoardAccount: mocks.link,
  requestMoonBoardImport: mocks.request,
}));
vi.mock('../../moonboard-import/moonboard-import-query-keys', () => ({
  MOONBOARD_IMPORT_STATUS_QUERY_KEY: ['moonboard-import-status'],
}));
vi.mock('../logbook-import-errors', () => ({ signInErrorFor: () => ({ kind: 'unreachable' }) }));
vi.mock('../logbook-import-analytics', () => ({ trackLogbookImportRequested: mocks.requested }));
vi.mock('../logbook-import-flag', () => ({ isLogbookImportOnboardingLive: () => mocks.flagLive }));
vi.mock('../use-logbook-imports', () => ({ LOGBOOK_IMPORTS_QUERY_KEY: ['logbook-imports'] }));

import { useLogbookSignIn } from '../use-logbook-sign-in';

async function submit(brand: 'moonboard' | 'kilter'): Promise<boolean> {
  const { result } = renderHook(() => useLogbookSignIn({ moonBoardImportEnabled: true }));
  let accepted = false;
  await act(async () => {
    accepted = await result.current.submit(brand, 'climber', 'secret');
  });
  return accepted;
}

describe('useLogbookSignIn analytics', () => {
  beforeEach(() => {
    mocks.generation = 1;
    mocks.flagLive = true;
    mocks.requested.mockReset();
    mocks.linkSucceeded.mockReset();
    mocks.link.mockReset().mockResolvedValue({ state: 'pending' });
    mocks.request.mockReset().mockResolvedValue({ state: 'pending' });
  });

  it('counts a MoonBoard copy once the server took the request', async () => {
    expect(await submit('moonboard')).toBe(true);
    expect(mocks.requested).toHaveBeenCalledExactlyOnceWith('moonboard');
  });

  it('counts nothing when the request fails after the link', async () => {
    mocks.request.mockRejectedValue(new Error('unreachable'));
    expect(await submit('moonboard')).toBe(false);
    expect(mocks.requested).not.toHaveBeenCalled();
  });

  it('counts nothing once another account signed in while the request was out', async () => {
    mocks.request.mockImplementation(async () => {
      mocks.generation += 2;
      return { state: 'pending' };
    });
    await submit('moonboard');
    expect(mocks.requested).not.toHaveBeenCalled();
  });

  it('counts nothing once the flag is off', async () => {
    mocks.flagLive = false;
    expect(await submit('moonboard')).toBe(true);
    expect(mocks.requested).not.toHaveBeenCalled();
  });

  it('leaves an Aurora board or Kilter to Board Account Linked', async () => {
    expect(await submit('kilter')).toBe(true);
    expect(mocks.linkSucceeded).toHaveBeenCalledOnce();
    expect(mocks.requested).not.toHaveBeenCalled();
  });
});
