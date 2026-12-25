import { beforeEach, describe, expect, it, vi } from 'vitest';

const { account } = vi.hoisted(() => ({ account: { changed: () => {} } }));
vi.mock('expo-file-system', async () => (await import('./fake-phone')).fileSystem);
vi.mock('react-native', async () => (await import('./fake-phone')).reactNative);
vi.mock('expo-crypto', () => {
  let made = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, '0')}` };
});
vi.mock('../../auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    account.changed = listener;
    return () => {};
  },
}));

import type { IncomingVideo } from '../incoming-video';
// Here already, so that every start of the app below finds the same phone.
import 'expo-file-system';
import 'react-native';
import { emptyPhone, files, GROUP, phone } from './fake-phone';
const OWN = 'file:///cache/boardsesh-shared-videos';
const own = () => [...files.keys()].filter((uri) => uri.startsWith(OWN));
const lent = (name: string): IncomingVideo => {
  const path = `content://media/${name}`;
  files.set(path, 5);
  return { kind: 'one', path, bytes: 5, mimeType: 'video/mp4' };
};
const copied = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The app starts: nothing in memory, and the files are still there. */
async function start() {
  vi.resetModules();
  const store = await import('../shared-video-store');
  const videos = await import('../receive-video');
  videos.startSharedVideos();
  const share = async (name: string, isSignedIn = true) => {
    videos.receiveVideo(lent(name), isSignedIn);
    await copied();
    const video = store.getUnopenedVideo();
    if (!video) {
      throw new Error('Nothing came in');
    }
    return video.id;
  };
  return { ...store, ...videos, share };
}

beforeEach(() => {
  emptyPhone();
  phone.os = 'android';
});

describe('a video shared with the app', () => {
  it('is copied at once, and waits for its screen', async () => {
    const app = await start();
    app.receiveVideo(lent('one'), true);
    const [video] = app.allSharedVideos();
    expect(video).toMatchObject({ stage: { kind: 'copying' }, isOpened: false });
    await copied();
    expect(app.getSharedVideo(video.id)?.stage).toEqual({ kind: 'ready', uri: own()[0], bytes: 5 });
  });

  it('says what is wrong with it', async () => {
    const app = await start();
    app.receiveVideo({ kind: 'several' }, true);
    expect(app.getUnopenedVideo()?.stage).toEqual({ kind: 'failed', problem: 'several' });
    app.receiveVideo({ kind: 'one', path: 'content://gone', bytes: 5, mimeType: 'video/mp4' }, true);
    await copied();
    expect(app.allSharedVideos().map(({ stage }) => stage)).toEqual([{ kind: 'failed', problem: 'unreadable' }]);
  });

  it('goes when the climber cancels', async () => {
    const app = await start();
    const id = await app.share('one');
    app.openSharedVideo(id);
    app.dropSharedVideo(id);
    expect([app.allSharedVideos(), own()]).toEqual([[], []]);
  });

  it('goes as soon as it is there when they cancelled before that', async () => {
    const app = await start();
    app.receiveVideo(lent('one'), true);
    const [{ id }] = app.allSharedVideos();
    app.openSharedVideo(id);
    app.dropSharedVideo(id);
    await copied();
    expect([app.allSharedVideos(), own()]).toEqual([[], []]);
  });

  it('is not deleted any more once it has been posted', async () => {
    const app = await start();
    const id = await app.share('one');
    app.openSharedVideo(id);
    app.markVideoUsed(id);
    app.dropSharedVideo(id);
    expect(app.allSharedVideos()).toEqual([]);
    expect(own()).toHaveLength(1);
  });

  it('gives way to the next one when neither has a screen yet', async () => {
    const app = await start();
    const first = await app.share('one');
    const second = await app.share('two');
    expect(app.allSharedVideos().map(({ id }) => id)).toEqual([second]);
    expect(own()).toEqual([expect.stringContaining(second)]);
    expect(second).not.toBe(first);
  });

  it('is taken in once when an iPhone hands the same share over twice', async () => {
    phone.os = 'ios';
    const path = `${GROUP}/shared-videos/1798000000000-0b9f6c1e-4e34-4f6e-9a65-0d3a0c5f1a11.mov`;
    const app = await start();
    files.set(path, 5);
    const share: IncomingVideo = { kind: 'one', path, bytes: 5, mimeType: 'video/quicktime' };
    app.receiveVideo(share, true);
    app.receiveVideo(share, true);
    await copied();
    expect(app.allSharedVideos().map(({ stage }) => stage)).toEqual([{ kind: 'ready', uri: own()[0], bytes: 5 }]);
  });

  it('leaves one alone that has a screen, also when the same video is shared again', async () => {
    const app = await start();
    const first = await app.share('one');
    app.openSharedVideo(first);
    const second = await app.share('one');
    expect(app.allSharedVideos().map(({ id }) => id)).toEqual([first, second]);
    expect(own()).toHaveLength(2);
  });
});

describe('signing in and out', () => {
  it('drops a video when the climber it was for signs out', async () => {
    const app = await start();
    const opened = await app.share('one');
    app.openSharedVideo(opened);
    await app.share('two');
    account.changed();
    expect([app.allSharedVideos(), own()]).toEqual([[], []]);
  });

  it('keeps one that came while nobody was signed in, until somebody is', async () => {
    const app = await start();
    const id = await app.share('one', false);
    account.changed();
    expect(app.getUnopenedVideo()?.id).toBe(id);
    app.openSharedVideo(id);
    account.changed();
    expect([app.allSharedVideos(), own()]).toEqual([[], []]);
  });
});

describe('starting the app again', () => {
  it('finds a video whose screen had not opened yet', async () => {
    const id = await (await start()).share('one');
    const again = await start();
    expect(again.getUnopenedVideo()).toMatchObject({ id, stage: { kind: 'ready', uri: own()[0], bytes: 5 } });
  });

  it('asks to share it again when Android closed the app before it was copied, and keeps no half of it', async () => {
    phone.copies = (_size, to) => {
      files.set(to, 2);
      return new Promise(() => {});
    };
    const app = await start();
    app.receiveVideo(lent('one'), true);
    expect(own()).toHaveLength(1);
    const [{ id }] = app.allSharedVideos();
    // Half a video plays, and could have been posted.
    const again = await start();
    expect(again.getUnopenedVideo()).toMatchObject({ id, stage: { kind: 'failed', problem: 'interrupted' } });
    expect(own()).toEqual([]);
    // Said once.
    expect((await start()).allSharedVideos()).toEqual([]);
  });

  it('forgets one that had its screen', async () => {
    const app = await start();
    app.openSharedVideo(await app.share('one'));
    expect((await start()).allSharedVideos()).toEqual([]);
    expect(own()).toEqual([]);
  });

  it('forgets one whose screen opened while it was still being copied', async () => {
    const app = await start();
    app.receiveVideo(lent('one'), true);
    app.openSharedVideo(app.allSharedVideos()[0].id);
    await copied();
    expect((await start()).allSharedVideos()).toEqual([]);
    expect(own()).toEqual([]);
  });
});
