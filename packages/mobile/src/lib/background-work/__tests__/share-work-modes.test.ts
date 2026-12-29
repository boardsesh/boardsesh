import { describe, expect, it, vi } from 'vitest';
import { mergedNeeds, needOf, shareWork, type NativeWork } from '../share-work';

/** The native side with every request in hand, to answer in any order. */
function fakeNative() {
  const answers: ((isBegun: boolean) => void)[] = [];
  const native = {
    isAvailable: vi.fn<NativeWork['isAvailable']>(() => true),
    begin: vi.fn<NativeWork['begin']>(() => new Promise<boolean>((resolve) => answers.push(resolve))),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(),
    keeperOf: () => 'running' as const,
    onKeeperChange: () => () => {},
    retry: () => {},
    onExpired: () => () => {},
    onExpiring: () => () => {},
    onAction: () => () => {},
  };
  return { native, answers };
}

const uploading = { title: 'Posting to Boardsesh', subtitle: 'Posting 1 of 2' };
const cutting = { title: 'Saving your video', subtitle: '40%', mode: 'local', localKind: 'media' } as const;
const unpacking = { title: 'Downloading Kilter', subtitle: 'Unpacking', mode: 'local' } as const;
const lastNeeds = ({ update }: ReturnType<typeof fakeNative>['native']) => update.mock.lastCall?.[0].needs;

describe('what the work on the shared card needs', () => {
  it('takes work for a transfer unless it says it is local, and local work for data unless it says media', () => {
    expect([needOf(), needOf('transfer', 'media'), needOf('local'), needOf('local', 'media')]).toEqual([
      'transfer',
      'transfer',
      'data',
      'media',
    ]);
    const card = { title: 'a', subtitle: 'b', fraction: 0 };
    expect(mergedNeeds([card, { ...card, need: 'media' }, { ...card, need: 'transfer' }])).toEqual([
      'transfer',
      'media',
    ]);
  });

  it('asks for a transfer when a source says nothing, as before there was a choice', async () => {
    const { native, answers } = fakeNative();
    const asked = shareWork(native).source('posting').begin(uploading);
    expect(native.begin).toHaveBeenCalledWith(expect.objectContaining({ needs: ['transfer'] }));
    answers[0]?.(true);
    await expect(asked).resolves.toBe(true);
  });

  it('tells the native side when a source joins, turns into other work or leaves', async () => {
    const { native, answers } = fakeNative();
    const shared = shareWork(native);
    const posting = shared.source('posting');
    const video = shared.source('cut');
    const asked = video.begin(cutting);
    answers[0]?.(true);
    await asked;
    expect(lastNeeds(native)).toEqual(['media']);
    await posting.begin(uploading);
    expect(lastNeeds(native)).toEqual(['media', 'transfer']);
    // New words and progress keep the kind of work.
    video.update({ title: 'Saving your video', subtitle: '60%', fraction: 0.6 });
    expect(lastNeeds(native)).toEqual(['media', 'transfer']);
    video.end(true);
    expect(lastNeeds(native)).toEqual(['transfer']);
    // The same source goes from sending to work on the phone.
    await posting.begin({ ...uploading, mode: 'local', localKind: 'media' });
    expect(lastNeeds(native)).toEqual(['media']);
    expect(native.begin).toHaveBeenCalledTimes(1);
    expect(native.end).not.toHaveBeenCalled();
  });

  // Without a network the transfer job waits. The unpacking beside it needs none and must not wait for that.
  it('asks again for local work that joins while a transfer waits for its start', async () => {
    const { native, answers } = fakeNative();
    const shared = shareWork(native);
    const first = shared.source('posting').begin(uploading);
    const second = shared.source('download').begin(unpacking);
    expect(native.begin.mock.calls.map(([{ needs }]) => needs)).toEqual([['transfer'], ['transfer', 'data']]);
    // A third with nothing new to ask for waits with them.
    const third = shared.source('export').begin(unpacking);
    expect(native.begin).toHaveBeenCalledTimes(2);
    answers[0]?.(false);
    answers[1]?.(true);
    await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
    expect(shared.source('download').isOnCard()).toBe(true);
  });

  it('says no to everyone when the last request is refused as well', async () => {
    const { native, answers } = fakeNative();
    const shared = shareWork(native);
    const first = shared.source('posting').begin(uploading);
    const second = shared.source('download').begin(unpacking);
    answers[1]?.(false);
    answers[0]?.(false);
    await expect(Promise.all([first, second])).resolves.toEqual([false, false]);
    expect(shared.source('download').isBeginning()).toBe(false);
    // The next one starts from nothing.
    void shared.source('download').begin(unpacking);
    expect(native.begin).toHaveBeenLastCalledWith(expect.objectContaining({ needs: ['data'] }));
  });

  it('lets a source ask whether the phone can do its kind of work', () => {
    const { native } = fakeNative();
    native.isAvailable.mockImplementation((mode = 'transfer') => mode === 'local');
    const download = shareWork(native).source('download');
    expect([download.isAvailable(), download.isAvailable('local')]).toEqual([false, true]);
  });

  it('does nothing where the phone cannot keep the app running', async () => {
    const work = await import('../../../../modules/background-work/src/index');
    const download = shareWork(work).source('download');
    expect(download.isAvailable('local')).toBe(false);
    await expect(download.begin(unpacking)).resolves.toBe(false);
    expect([download.isOnCard(), download.isBeginning()]).toEqual([false, false]);
  });
});
