import { describe, expect, it, vi } from 'vitest';
import { shareWork } from '../share-work';
import { fakeNativeWork } from './fake-native-work';

const posting = { title: 'Posting to Boardsesh', subtitle: '10%' };
const scanning = { title: 'Checking your videos', subtitle: '3 of 12' };

async function bothOnCard() {
  const fake = fakeNativeWork();
  const shared = shareWork(fake.native);
  const post = shared.source('posting');
  const scan = shared.source('scan');
  await post.begin(posting);
  await scan.begin(scanning);
  fake.native.update.mockClear();
  return { ...fake, shared, post, scan };
}

describe('the half second in which the system lets the app go', () => {
  it('keeps nobody running any more, and says so at once', async () => {
    const { expiring, expired, post, scan, native } = await bothOnCard();
    const heard: boolean[] = [];
    post.onCardChange(() => heard.push(post.isOnCard()));
    expiring('heat');
    expect([post.isOnCard(), scan.isOnCard()]).toEqual([false, false]);
    expect(heard).toEqual([false]);
    // Nothing to say on a card that goes, and nothing can join it.
    post.update({ ...posting, fraction: 0.5 });
    expect(native.update).not.toHaveBeenCalled();
    await expect(scan.begin(scanning)).resolves.toBe(false);
    expired('heat');
    await expect(post.begin(posting)).resolves.toBe(true);
    expect([post.isOnCard(), native.begin.mock.calls.length]).toEqual([true, 2]);
  });

  it('still tells a source that let go in between that the system stopped it', async () => {
    const { expiring, expired, post, scan, native } = await bothOnCard();
    const stopped = vi.fn();
    scan.onExpired(stopped);
    expiring('system');
    // Both hear that nothing keeps them running, and stop by themselves.
    scan.end(false);
    post.end(false);
    // Ended by the app, the module would never say that the system did it.
    expect(native.end).not.toHaveBeenCalled();
    expired('system');
    expect(stopped.mock.calls).toEqual([['system']]);
    expect(scan.isOnCard()).toBe(false);
  });
});

describe('one description for the whole card', () => {
  it('takes the place of the merged words, and keeps the bytes', async () => {
    const { shared, post, native } = await bothOnCard();
    const face = { title: 'Posting 3 videos and 1 more', subtitle: '40%', fraction: 0.3, tapUrl: 'a', action: null };
    let isOn = true;
    shared.describeWith(() => (isOn ? face : null));
    post.update({ ...posting, fraction: 0.9, transfer: { total: 10, sent: 4 } });
    expect(native.update).toHaveBeenLastCalledWith({
      ...face,
      needs: ['transfer'],
      transfer: { total: 10, sent: 4 },
    });
    isOn = false;
    post.update({ ...posting, fraction: 0.9 });
    expect(native.update).toHaveBeenLastCalledWith(expect.objectContaining({ title: posting.title }));
    shared.describeWith(null);
    post.end(true);
    expect(native.update).toHaveBeenLastCalledWith(expect.objectContaining({ title: scanning.title }));
  });
});
