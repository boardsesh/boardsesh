// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clipOf, phone, phoneLibrary, playing, press, settled, show, startSorting } from './sorting-source-harness';

import { native } from '../../video-post/__tests__/fake-native';
import { cloudDownloads, closeCloudDownloads } from '../../../lib/attempts/cloud-downloads';

const linked = clipOf('one', { bytes: 1, link: 'here', version: 'first' });
const calls = () => phoneLibrary.asked.map(({ id, network }) => `${id} ${network}`);

beforeEach(() => {
  startSorting();
  phoneLibrary.uri.mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  closeCloudDownloads(phoneLibrary.archive);
});

describe('sorting: a video in iCloud is only fetched when they ask', () => {
  it('goes on when they look at another video, and plays it once it is in', async () => {
    const { asked } = phoneLibrary;
    const shows = await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(calls()).toEqual(['one false', 'one true']);
    await shows({ focused: false });
    expect(asked[1].release).not.toHaveBeenCalled();
    act(() => asked[1].progress(0.7));

    await shows({ focused: true });
    await act(async () => asked[2].fails('cloud'));
    expect(screen.getByText('Getting it from iCloud · 70%')).toBeTruthy();
    await act(async () => asked[1].opens('file:///photos/one.mp4'));
    // From the phone now, and nobody pressed anything.
    expect(calls()).toEqual(['one false', 'one true', 'one false', 'one false']);
    await act(async () => asked[3].opens('file:///photos/one.mp4'));
    expect(playing()).toBe('file:///photos/one.mp4');
    cleanup();
    expect(asked[3].release).toHaveBeenCalled();
  });

  it('takes its place in the one queue there is, before the others that wait', async () => {
    const { archive, asked } = phoneLibrary;
    const { queue } = cloudDownloads(archive);
    cloudDownloads(archive).add(['x', 'y', 'z', 'two', 'one']);
    await settled();
    await show(linked);
    expect(calls()).toEqual(['x true', 'y true', 'one false']);
    await act(async () => asked[2].fails('cloud'));
    // The page beside it is not in front, so it stays where it was.
    expect([...queue.current().items.keys()]).toEqual(['one', 'x', 'y', 'z', 'two']);
    expect(screen.getByText('Next in line from iCloud')).toBeTruthy();
    await act(async () => asked[0].opens('file:///photos/x.mp4'));
    expect(calls().at(-1)).toBe('one true');
  });

  it('keeps a yes to mobile data to the video it was about', async () => {
    const { archive, asked } = phoneLibrary;
    phone.network = { type: 'cellular', details: null };
    cloudDownloads(archive).add(['x', 'y']);
    await settled();
    await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(phone.asked).toHaveLength(1);
    expect(calls()).toEqual(['one false', 'one true']);
    expect(cloudDownloads(archive).queue.current().items.get('x')).toEqual({ state: 'waiting', hold: 'data' });
  });

  it('gets one again that the phone did not keep, once and without a second button', async () => {
    const { asked } = phoneLibrary;
    await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    await act(async () => asked[1].opens('file:///photos/one.mp4'));
    await act(async () => asked[2].fails('cloud'));
    expect(asked[3].network).toBe(true);
    await act(async () => asked[3].fails('cloud'));
    expect(calls()).toEqual(['one false', 'one true', 'one false', 'one true']);
    expect(screen.getByText('This video is in iCloud.')).toBeTruthy();
  });

  it('asks the queue again when iCloud did not bring it, instead of the phone', async () => {
    const { asked } = phoneLibrary;
    await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    await act(async () => asked[1].fails('full'));
    await press('Try again');
    expect(calls()).toEqual(['one false', 'one true', 'one true']);
  });

  it('does nothing with a yes to mobile data that comes after they left the page', async () => {
    const { asked } = phoneLibrary;
    phone.network = { type: 'cellular', details: null };
    let say: (answer: boolean) => void = () => {};
    phone.answers = [new Promise<boolean>((resolve) => (say = resolve))];
    const shows = await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(phone.asked).toHaveLength(1);
    await shows({ focused: false });
    await act(async () => say(true));
    await settled();
    await shows({ focused: true });
    expect(asked.map(({ network }) => network)).toEqual([false, false]);
  });

  it('asks before it goes to iCloud, says how far that is and can be stopped', async () => {
    const { asked } = phoneLibrary;
    await show(linked);
    expect(asked[0].network).toBe(false);
    await act(async () => asked[0].fails('cloud'));
    native.said = [];
    await press('Get it now');
    expect(phone.asked).toEqual([]);
    expect(asked[1].network).toBe(true);
    act(() => asked[1].progress(0.1));
    act(() => asked[1].progress(0.5));
    expect(screen.getByText('Getting it from iCloud · 50%')).toBeTruthy();
    // Once, not every percentage.
    expect(native.said).toHaveLength(1);
    await press('Cancel');
    expect(asked[1].release).toHaveBeenCalled();
    expect(screen.getByText('This video is in iCloud.')).toBeTruthy();
    await press('Get it now');
    await act(async () => asked[2].fails('offline'));
    expect(screen.getByText('This video is in iCloud. Connect to get it.')).toBeTruthy();
  });

  it('does not use mobile data without a yes', async () => {
    const { asked } = phoneLibrary;
    phone.network = { type: 'cellular', details: null };
    phone.answers = [false, true];
    await show(linked);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(asked).toHaveLength(1);
    await press('Get it now');
    expect(asked[1].network).toBe(true);
  });
});
