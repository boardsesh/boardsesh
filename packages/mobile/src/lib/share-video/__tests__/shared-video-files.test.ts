import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-file-system', async () => (await import('./fake-phone')).fileSystem);
vi.mock('react-native', async () => (await import('./fake-phone')).reactNative);

import { emptyPhone, files, GROUP, phone } from './fake-phone';
import { stopWaiting, sweepSharedVideos, takeInVideo } from '../shared-video-files';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const NOW = 1_798_000_000_000;
const ID = '0b9f6c1e-4e34-4f6e-9a65-0d3a0c5f1a11';
const OTHER_ID = '1c9f6c1e-4e34-4f6e-9a65-0d3a0c5f1a22';
const OWN = 'file:///cache/boardsesh-shared-videos';
const LEFT_BY_EXTENSION = `${GROUP}/shared-videos/${NOW - 1_000}-${ID}.mov`;
const IN_PHOTOS = 'content://media/external/video/7';
const arrival = { id: ID, arrivedMs: NOW };

const fromPhotos = (path: string, bytes: number | null, mimeType = 'video/quicktime') =>
  takeInVideo({ kind: 'one', path, bytes, mimeType }, arrival);
const problemOf = (path: string, bytes: number | null) =>
  fromPhotos(path, bytes).then(
    () => null,
    (error: { problem: string; message: string }) => error,
  );
const onPhone = (os: 'ios' | 'android', path: string, bytes: number) => {
  phone.os = os;
  files.set(path, bytes);
};

beforeEach(emptyPhone);

describe('taking a shared video in', () => {
  it('moves it out of the folder the extension shares with the app', async () => {
    onPhone('ios', LEFT_BY_EXTENSION, 80 * MB);
    const { uri, bytes } = await fromPhotos(`file://${LEFT_BY_EXTENSION}`, 80 * MB);
    expect([uri, bytes]).toEqual([`${OWN}/waiting-${NOW}-${ID}.mov`, 80 * MB]);
    expect([...files.keys()]).toEqual([uri]);
  });

  it('copies what another Android app lends us, and leaves theirs alone', async () => {
    onPhone('android', IN_PHOTOS, 80 * MB);
    const { uri } = await fromPhotos(IN_PHOTOS, 80 * MB, 'video/mp4');
    expect(uri).toBe(`${OWN}/waiting-${NOW}-${ID}.mp4`);
    expect([...files.keys()]).toEqual([IN_PHOTOS, uri]);
  });

  it.each([
    ['ios', '/var/mobile/Library/Preferences/secrets.plist'],
    ['ios', `${GROUP}/shared-videos/../widget.json`],
    ['android', 'file:///data/data/com.boardsesh.app/databases/boardsesh.db'],
  ] as const)('takes nothing else on %s: %s', async (os, path) => {
    onPhone(os, path, 5);
    expect(await problemOf(path, 5)).toMatchObject({ problem: 'unreadable' });
    expect(files.get(path)).toBe(5);
    expect(phone.asked).toEqual([]);
  });

  it('refuses one over 4 GB before it copies anything', async () => {
    const copy = vi.fn((size: number) => size);
    phone.copies = copy;
    onPhone('android', IN_PHOTOS, 4 * GB + 1);
    expect(await problemOf(IN_PHOTOS, 4 * GB + 1)).toMatchObject({ problem: 'too-large' });
    expect(copy).not.toHaveBeenCalled();
    expect([...files.keys()]).toEqual([IN_PHOTOS]);
  });

  it('takes one of exactly 4 GB', async () => {
    onPhone('android', IN_PHOTOS, 4 * GB);
    expect(await problemOf(IN_PHOTOS, 4 * GB)).toBeNull();
  });

  it('measures its own copy, whatever the other app said', async () => {
    onPhone('android', IN_PHOTOS, 5 * GB);
    expect(await problemOf(IN_PHOTOS, 3 * MB)).toMatchObject({ problem: 'too-large' });
    expect([...files.keys()]).toEqual([IN_PHOTOS]);
  });

  it('leaves the phone 100 MB', async () => {
    onPhone('android', IN_PHOTOS, 80 * MB);
    phone.free = 180 * MB;
    expect(await problemOf(IN_PHOTOS, 80 * MB)).toMatchObject({ problem: 'phone-full' });
    phone.free = 180 * MB + 1;
    expect(await problemOf(IN_PHOTOS, 80 * MB)).toBeNull();
  });

  it('says that the phone is full when the extension had no room for it', async () => {
    phone.free = 90 * MB;
    expect(await problemOf(LEFT_BY_EXTENSION, 80 * MB)).toMatchObject({ problem: 'phone-full' });
  });

  it('says it is unreadable when there is nothing in it', async () => {
    onPhone('android', IN_PHOTOS, 0);
    expect(await problemOf(IN_PHOTOS, 0)).toMatchObject({ problem: 'unreadable' });
    // The other app didn’t say so, and our copy shows it.
    expect(await problemOf(IN_PHOTOS, null)).toMatchObject({ problem: 'unreadable' });
    expect([...files.keys()]).toEqual([IN_PHOTOS]);
  });

  it('copies one whose size nobody knows, and measures the copy', async () => {
    onPhone('android', IN_PHOTOS, 80 * MB);
    expect((await fromPhotos(IN_PHOTOS, null)).bytes).toBe(80 * MB);
    onPhone('android', IN_PHOTOS, 4 * GB + 1);
    expect(await problemOf(IN_PHOTOS, null)).toMatchObject({ problem: 'too-large' });
  });

  it('wants room for 250 MB when nobody knows the size', async () => {
    onPhone('android', IN_PHOTOS, 5);
    phone.free = 350 * MB;
    expect(await problemOf(IN_PHOTOS, null)).toMatchObject({ problem: 'phone-full' });
    phone.free = 350 * MB + 1;
    expect(await problemOf(IN_PHOTOS, null)).toBeNull();
  });

  it('says it is unreadable when it isn’t there, also without a size', async () => {
    phone.os = 'android';
    expect(await problemOf(IN_PHOTOS, null)).toMatchObject({ problem: 'unreadable' });
  });

  it('keeps nothing of a copy that broke off, and never says which file it was', async () => {
    onPhone('android', IN_PHOTOS, 80 * MB);
    phone.copies = (_size, to) => {
      files.set(to, 12);
      throw new Error(`EPERM: ${IN_PHOTOS}`);
    };
    const problem = await problemOf(IN_PHOTOS, 80 * MB);
    expect(problem).toMatchObject({ problem: 'unreadable' });
    expect(problem?.message).not.toContain('content:');
    expect([...files.keys()]).toEqual([IN_PHOTOS]);
  });

  it('deletes what the extension left when it was no good', async () => {
    onPhone('ios', LEFT_BY_EXTENSION, 5 * GB);
    expect(await problemOf(LEFT_BY_EXTENSION, 5 * GB)).toMatchObject({ problem: 'too-large' });
    expect(files.size).toBe(0);
  });
});

describe('what an earlier run of the app left behind', () => {
  const waiting = (minutesAgo: number, id = ID) => `${OWN}/waiting-${NOW - minutesAgo * 60_000}-${id}.mov`;
  const taking = (minutesAgo: number) => `${OWN}/taking-${NOW - minutesAgo * 60_000}-${OTHER_ID}.mp4`;

  it('finds the video again whose screen had not opened yet', () => {
    files.set(waiting(5), 80 * MB);
    expect(sweepSharedVideos(NOW)).toEqual({
      id: ID,
      arrivedMs: NOW - 5 * 60_000,
      stage: { kind: 'ready', uri: waiting(5), bytes: 80 * MB },
    });
  });

  it('knows about one that was never copied to the end, and keeps none of it', () => {
    files.set(waiting(9), 80 * MB).set(taking(5), 12);
    expect(sweepSharedVideos(NOW)).toEqual({
      id: OTHER_ID,
      arrivedMs: NOW - 5 * 60_000,
      stage: { kind: 'failed', problem: 'interrupted' },
    });
    expect(files.size).toBe(0);
    files.set(taking(61), 12);
    expect(sweepSharedVideos(NOW)).toBeNull();
  });

  it('keeps a whole one that came after one that was cut off', () => {
    files.set(taking(9), 12).set(waiting(5), 80 * MB);
    expect(sweepSharedVideos(NOW)).toMatchObject({ id: ID, stage: { kind: 'ready' } });
    expect([...files.keys()]).toEqual([waiting(5)]);
  });

  it('keeps only the last of them', () => {
    files.set(waiting(9), 1).set(waiting(3, OTHER_ID), 2);
    expect(sweepSharedVideos(NOW)?.id).toBe(OTHER_ID);
    expect([...files.keys()]).toEqual([waiting(3, OTHER_ID)]);
  });

  it('deletes one that had its screen, one from over an hour ago and one with a date to come', () => {
    files
      .set(stopWaitingUri(waiting(5)), 1)
      .set(waiting(61), 1)
      .set(waiting(-5), 1);
    expect(sweepSharedVideos(NOW)).toBeNull();
    expect(files.size).toBe(0);
  });

  const stopWaitingUri = (uri: string) => {
    files.set(uri, 1);
    return stopWaiting(uri);
  };

  it('leaves what the extension wrote just now, for the app that is opening for it', () => {
    const old = `${GROUP}/shared-videos/${NOW - 11 * 60_000}-${OTHER_ID}.mov`;
    files.set(LEFT_BY_EXTENSION, 1).set(old, 1).set(`${GROUP}/widget.json`, 1);
    expect(sweepSharedVideos(NOW)).toBeNull();
    expect([...files.keys()]).toEqual([LEFT_BY_EXTENSION, `${GROUP}/widget.json`]);
  });

  it('never stops the app from starting, and still has the video, when the app group can’t be read', () => {
    phone.isGroupBroken = true;
    files.set(waiting(5), 1);
    expect(sweepSharedVideos(NOW)?.id).toBe(ID);
  });
});
