import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasPickedVideos } from '../../../lib/picked-videos';

type Answer = { assets: { uri: string }[] | null };
const { picks, discarded, phone } = vi.hoisted(() => ({
  /** Every picker that was opened. An iPhone never settles one that it closed for another screen. */
  picks: [] as { answer: (answer: Answer) => void; fail: (error: Error) => void }[],
  discarded: [] as string[],
  phone: { os: 'ios', whileOpen: () => {}, wasSaid: false, styles: [] as unknown[] },
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('expo-image-picker', () => ({
  UIImagePickerPresentationStyle: { OVER_FULL_SCREEN: 'overFullScreen' },
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  launchImageLibraryAsync: ({ presentationStyle }: { presentationStyle?: string }) =>
    new Promise<Answer>((resolve, reject) => {
      phone.styles.push(presentationStyle);
      phone.whileOpen();
      picks.push({ answer: resolve, fail: reject });
    }),
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => discarded.push(uri),
}));

import {
  allSharedVideos,
  changeSharedVideo,
  forgetSharedVideo,
  putSharedVideo,
} from '../../../lib/share-video/shared-video-store';
import { pickerIsBusy, pickVideos } from '../pick-videos';

const comesIn = (id: string) =>
  putSharedVideo({ id, arrivedMs: 0, stage: { kind: 'copying' }, isUnclaimed: false, isOpened: false });
const opens = (id: string) => changeSharedVideo(id, { isOpened: true });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
/** What a pick came to, or that whoever asked still waits. */
const now = (pick: Promise<unknown>) => Promise.race([pick, settled().then(() => 'waiting')]);

beforeEach(() => {
  picks.length = 0;
  discarded.length = 0;
  Object.assign(phone, { os: 'ios', styles: [] });
  allSharedVideos().forEach(({ id }) => forgetSharedVideo(id));
});

describe('the phone’s own video picker', () => {
  it('says that a video is being picked before the picker writes one, so no clean-up takes it', () => {
    expect(hasPickedVideos()).toBe(false);
    phone.whileOpen = () => {
      phone.wasSaid = hasPickedVideos();
    };
    void pickVideos(1);
    expect(phone.wasSaid).toBe(true);
  });

  it('gives what was picked, and nothing to a climber who went back', async () => {
    const [first, second] = [pickVideos(1), pickVideos(1)];
    picks[0].answer({ assets: [{ uri: 'one.mov' }, { uri: 'two.mov' }] });
    picks[1].answer({ assets: null });
    expect([await first, await second]).toEqual([[{ uri: 'one.mov' }], []]);
  });

  it('passes on that it broke', async () => {
    const pick = pickVideos(1);
    picks[0].fail(new Error('iCloud'));
    await expect(pick).rejects.toThrow('iCloud');
  });

  it('stops waiting when a shared video opens its screen, and not before', async () => {
    const pick = pickVideos(1);
    comesIn('shared');
    expect(await now(pick)).toBe('waiting');
    opens('shared');
    expect(await now(pick)).toEqual([]);
  });

  it('goes on next to a shared video that was open already', async () => {
    comesIn('shared');
    opens('shared');
    const pick = pickVideos(1);
    changeSharedVideo('shared', { stage: { kind: 'used' } });
    expect(await now(pick)).toBe('waiting');
  });

  it('deletes what comes too late, and leaves the pick after it alone', async () => {
    const [left, failed] = [pickVideos(1), pickVideos(1)];
    comesIn('shared');
    opens('shared');
    await Promise.all([left, failed]);
    const next = pickVideos(1);
    picks[0].answer({ assets: [{ uri: 'late.mov' }] });
    picks[1].fail(new Error('iCloud'));
    expect(await now(next)).toBe('waiting');
    expect(discarded).toEqual(['late.mov']);
    picks[2].answer({ assets: [{ uri: 'next.mov' }] });
    expect(await next).toEqual([{ uri: 'next.mov' }]);
    expect(discarded).toEqual(['late.mov']);
  });

  it('covers the whole screen for whoever draws something under it', () => {
    void pickVideos(1, { isFullScreen: true });
    void pickVideos(1);
    expect(phone.styles).toEqual(['overFullScreen', undefined]);
  });
});

describe('Android’s picker, which turns a pick down while it copies the one before', () => {
  beforeEach(() => {
    phone.os = 'android';
  });

  it('opens once that copy is there, or broke', async () => {
    const left = pickVideos(1);
    const next = pickVideos(1);
    expect(await now(next)).toBe('waiting');
    expect([picks.length, pickerIsBusy() !== null]).toEqual([1, true]);
    picks[0].fail(new Error('gone'));
    await expect(left).rejects.toThrow('gone');
    await settled();
    expect(picks).toHaveLength(2);
    picks[1].answer({ assets: [{ uri: 'next.mov' }] });
    expect(await next).toEqual([{ uri: 'next.mov' }]);
    expect(pickerIsBusy()).toBeNull();
  });

  it('stays closed when another app shared a video during the wait', async () => {
    void pickVideos(1);
    const next = pickVideos(1);
    comesIn('shared');
    opens('shared');
    expect(await next).toEqual([]);
    picks[0].answer({ assets: null });
    await settled();
    expect([picks.length, pickerIsBusy()]).toEqual([1, null]);
  });

  it('is never waited for on an iPhone, which copies next to an open picker', () => {
    phone.os = 'ios';
    void pickVideos(1);
    void pickVideos(1);
    expect([picks.length, pickerIsBusy()]).toEqual([2, null]);
  });
});
