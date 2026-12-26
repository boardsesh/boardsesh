import { beforeEach, describe, expect, it, vi } from 'vitest';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { GET_TICKS, SAVE_TICK, UPDATE_TICK } from '@boardsesh/graphql/operations';
import { requestBoardOperation } from '../request-board-operation';

const { request, sameUser } = vi.hoisted(() => ({ request: vi.fn(), sameUser: vi.fn() }));
vi.mock('../offline-request', () => ({ offlineAwareRequest: request }));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: sameUser,
}));

const rejection = (message: string) => ({ response: { errors: [{ message }] } });
const raw = { uuid: 'tick', quality: 4, difficulty: null };
const variables = {
  input: { ...raw, qualityEdited: false, difficultyEdited: true, opinionAt: '2026-12-12T08:00:00Z' },
};

describe('earlier tick schema', () => {
  beforeEach(() => {
    request.mockReset().mockResolvedValue({});
    sameUser.mockReturnValue(true);
  });

  it.each([SAVE_TICK, UPDATE_TICK])('retries a rejected tick with its raw values intact', async (document) => {
    request.mockRejectedValueOnce(rejection('Field "opinionAt" is not defined by type "SaveTickInput".'));
    await requestBoardOperation(document, variables);
    expect(request).toHaveBeenLastCalledWith(document, { input: raw });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('omits the vote angle only for an API without voting support', async () => {
    const input = { ...variables.input, opinionAngle: 40 };
    const unsupported = (field: string) => ({ message: `Field "${field}" is not defined by type "UpdateTickInput".` });
    const guardOnly = { response: { errors: [unsupported('opinionAngle')] } };
    request.mockRejectedValueOnce(guardOnly);
    await expect(requestBoardOperation(UPDATE_TICK, { input })).rejects.toBe(guardOnly);
    request.mockRejectedValueOnce({
      response: { errors: ['qualityEdited', 'difficultyEdited', 'opinionAngle'].map(unsupported) },
    });
    await requestBoardOperation(UPDATE_TICK, { input });
    expect(request).toHaveBeenLastCalledWith(UPDATE_TICK, { input: raw });
  });

  it('keeps current opinions when an older API lacks only the row revision', async () => {
    expect(GET_TICKS).toContain('updatedAt');
    request.mockRejectedValueOnce(rejection('Cannot query field "updatedAt" on type "ClimbOpinion".'));
    await requestBoardOperation(GET_TICKS, variables);
    expect(request.mock.calls[1][0]).not.toContain('updatedAt');
    expect(request.mock.calls[1][0]).toContain('currentOpinion');
  });

  it('retains historical fields in a legacy logbook query', async () => {
    request.mockRejectedValueOnce(rejection('Cannot query field "currentOpinion" on type "Tick".'));
    await requestBoardOperation(GET_TICKS, variables);
    expect(request.mock.calls[1][0]).not.toContain('currentOpinion');
    expect(request.mock.calls[1][0]).toContain('effectiveQuality');
  });

  it('does not resend on transport failure or a credential change', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(requestBoardOperation(SAVE_TICK, variables)).rejects.toThrow('offline');
    sameUser.mockReturnValue(false);
    const error = rejection('Field "opinionAt" is not defined by type "UpdateTickInput".');
    request.mockRejectedValueOnce(error);
    await expect(requestBoardOperation(UPDATE_TICK, variables)).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('a tick saved straight on the server', () => {
  const climb = { boardType: 'kilter', climbUuid: 'climb' };
  const saveTick = (status: string) =>
    requestBoardOperation(SAVE_TICK, { input: { ...climb, status, climbedAt: '2026-12-01T12:00:00.000Z' } });
  const isMarkedSent = () => climbLaterStore.getSave(climb)?.isSent ?? false;

  beforeEach(() => {
    request.mockReset().mockResolvedValue({});
    sameUser.mockReturnValue(true);
    const save = { ...climb, angle: 40, isMirror: false, savedAt: '2026-12-01T10:00:00.000Z' };
    climbLaterStore.reset();
    climbLaterStore.replaceAll([save], climbLaterStore.getWriteStamp());
  });

  it('marks the climb sent on Climb later when it is a send, with no other request', async () => {
    await saveTick('attempt');
    expect(isMarkedSent()).toBe(false);
    await saveTick('send');
    expect(isMarkedSent()).toBe(true);
    expect(climbLaterStore.getCount()).toBe(1);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('stays saved when Climb later cannot take the news', async () => {
    const broken = vi.spyOn(climbLaterStore, 'noteTick').mockImplementation(() => {
      throw new Error('a listener broke');
    });
    request.mockResolvedValue({ saveTick: { uuid: 'tick' } });
    await expect(saveTick('send')).resolves.toEqual({ saveTick: { uuid: 'tick' } });
    expect(request).toHaveBeenCalledOnce();
    broken.mockRestore();
  });

  it('marks nothing when the save failed or the account changed', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(saveTick('send')).rejects.toThrow('offline');
    sameUser.mockReturnValue(false);
    await saveTick('send');
    expect(isMarkedSent()).toBe(false);
  });
});
