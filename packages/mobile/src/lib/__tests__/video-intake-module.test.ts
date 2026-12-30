import { beforeEach, describe, expect, it, vi } from 'vitest';

const optionalModule = vi.hoisted(() => vi.fn());
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: optionalModule }));

const JOB = 'c0a80101-0000-4000-8000-000000000001';

async function intakeOver(native: Record<string, unknown> | null) {
  optionalModule.mockReturnValue(native);
  const { videoIntake } = await import('../../../modules/video-intake/src');
  return videoIntake;
}

async function failureOf(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error('it did not fail');
    },
    (failure: unknown) => failure,
  );
}

/** Like the ones Expo makes, with the text of the phone inside. */
const nativeFailure = (code: string) =>
  Object.assign(new Error(`Call to function 'BoardseshVideoIntake.load' failed: IMG_1234.MOV`), { code });

beforeEach(() => {
  vi.resetModules();
  optionalModule.mockReset();
});

describe('the video picker of the phone', () => {
  it('is not there on an older binary, or in a browser', async () => {
    expect(await intakeOver(null)).toBeNull();
    const browser = await import('../../../modules/video-intake/src/index.web');
    expect(browser.videoIntake).toBeNull();
    expect(new browser.VideoIntakeError('offline')).toMatchObject({ name: 'VideoIntakeError', code: 'offline' });
  });

  it('passes a pick and a dismissal on as they are', async () => {
    const picked = { job: JOB, items: [{ index: 0, bytes: 12 }, { index: 1 }] };
    const pick = vi.fn().mockResolvedValueOnce(picked).mockResolvedValueOnce(null);
    const intake = await intakeOver({ pick });
    await expect(intake?.pick({ owner: 'someone', limit: 50 })).resolves.toEqual(picked);
    await expect(intake?.pick({ owner: 'someone', limit: 50 })).resolves.toBeNull();
    expect(pick).toHaveBeenCalledWith('someone', 50);
  });

  it.each(['offline', 'full', 'unreadable', 'cancelled', 'lost'])('says %s and nothing else', async (code) => {
    const intake = await intakeOver({ load: vi.fn().mockRejectedValue(nativeFailure(code)) });
    const failure = await failureOf(intake!.load(JOB, 0));
    expect(failure).toMatchObject({ name: 'VideoIntakeError', code, message: code });
    expect(String((failure as Error).stack)).not.toContain('IMG_1234');
    expect((failure as Error).cause).toBeUndefined();
  });

  it('turns any other failure into a fixed code', async () => {
    const native = {
      load: vi.fn().mockRejectedValue(nativeFailure('ERR_SOMETHING')),
      pick: vi.fn().mockRejectedValueOnce(nativeFailure('busy')).mockRejectedValueOnce(nativeFailure('offline')),
    };
    const intake = await intakeOver(native);
    expect(await failureOf(intake!.load(JOB, 0))).toMatchObject({ code: 'unreadable' });
    expect(await failureOf(intake!.pick({ owner: 'a', limit: 1 }))).toMatchObject({ code: 'busy' });
    expect(await failureOf(intake!.pick({ owner: 'a', limit: 1 }))).toMatchObject({ code: 'unavailable' });
  });

  it.each(['cancel', 'release', 'pending'] as const)('says nothing of the phone when %s fails', async (call) => {
    const intake = await intakeOver({ [call]: vi.fn().mockRejectedValue(nativeFailure('ERR_SOMETHING')) });
    const failure = await failureOf(intake![call](JOB));
    expect(failure).toMatchObject({ name: 'VideoIntakeError', code: 'unavailable', message: 'unavailable' });
    expect(String((failure as Error).stack)).not.toContain('IMG_1234');
  });

  it('opens earlier videos by their ids, where the phone can', async () => {
    const reopened = { job: JOB, items: [{ index: 0 }, { index: 1, reason: 'gone' }] };
    const reopen = vi.fn().mockResolvedValueOnce(reopened).mockRejectedValueOnce(nativeFailure('ERR_SOMETHING'));
    const intake = await intakeOver({ reopen });
    await expect(intake?.reopen?.(['one', 'two'])).resolves.toEqual(reopened);
    expect(reopen).toHaveBeenCalledWith(['one', 'two']);
    const failure = await failureOf(intake!.reopen!(['one']));
    expect(failure).toMatchObject({ code: 'unavailable', message: 'unavailable' });
  });

  it('says that it can not open them by id on Android and in an older binary', async () => {
    expect((await intakeOver({ pick: vi.fn() }))?.reopen).toBeNull();
  });

  it('cancels one load or the whole job', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const intake = await intakeOver({ cancel });
    await intake?.cancel(JOB, 0);
    await intake?.cancel(JOB);
    expect(cancel.mock.calls).toEqual([
      [JOB, 0],
      [JOB, null],
    ]);
  });

  it('hands over the native progress events', async () => {
    const remove = vi.fn();
    const addListener = vi.fn().mockReturnValue({ remove });
    const listener = vi.fn();
    const intake = await intakeOver({ addListener });
    intake?.addProgressListener(listener).remove();
    expect(addListener).toHaveBeenCalledWith('onVideoIntakeProgress', listener);
    expect(remove).toHaveBeenCalledOnce();
  });
});
