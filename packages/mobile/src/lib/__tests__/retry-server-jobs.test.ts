import { QueryClient } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';

const { request, requestImport, session } = vi.hoisted(() => ({
  request: vi.fn(),
  requestImport: vi.fn(),
  session: { generation: 1 },
}));
vi.mock('../graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../moonboard-import/moonboard-import-api', () => ({ requestMoonBoardImport: requestImport }));
vi.mock('../auth-store', () => ({
  captureAuthCredentialGeneration: () => session.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === session.generation,
}));

import { requestMoonBoardImportAgain } from '../moonboard-import/request-moonboard-import-again';
import { retrySprayDetection } from '../spray/retry-spray-detection';

const STATUS_KEY = ['moonboardImportStatus'];
const DETECTION_KEY = ['spray-wall-detection', 'wall', 'photo'];
const PHOTO = { id: 'job', wallUuid: 'wall', versionId: 'photo' };
const signOut = () => {
  session.generation += 1;
};
let queryClient: QueryClient;

beforeEach(() => {
  queryClient = new QueryClient();
  request.mockReset();
  requestImport.mockReset();
});

it('puts the new answer where every reader looks', async () => {
  request.mockResolvedValue({ retrySprayWallDetection: { ...PHOTO, status: 'pending' } });
  requestImport.mockResolvedValue({ linked: true });
  await retrySprayDetection(queryClient, PHOTO);
  await requestMoonBoardImportAgain(queryClient);
  expect(queryClient.getQueryData(DETECTION_KEY)).toMatchObject({ status: 'pending' });
  expect(queryClient.getQueryData(STATUS_KEY)).toEqual({ linked: true });
});

it('drops an answer that lands under another account', async () => {
  request.mockImplementation(async () => {
    signOut();
    return { retrySprayWallDetection: PHOTO };
  });
  await retrySprayDetection(queryClient, PHOTO);
  requestImport.mockImplementation(async () => {
    signOut();
    return { linked: true };
  });
  await requestMoonBoardImportAgain(queryClient);
  expect(queryClient.getQueryCache().getAll()).toEqual([]);
});

it('reads the MoonBoard status again when the request is refused, and says so', async () => {
  queryClient.setQueryData(STATUS_KEY, { linked: true });
  requestImport.mockRejectedValue(new Error('closed'));
  await expect(requestMoonBoardImportAgain(queryClient)).rejects.toThrow('closed');
  expect(queryClient.getQueryState(STATUS_KEY)?.isInvalidated).toBe(true);
});
