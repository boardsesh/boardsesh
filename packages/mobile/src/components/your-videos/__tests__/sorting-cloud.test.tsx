// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clipOf, phone, phoneLibrary, playing, press, show, startSorting } from './sorting-source-harness';

import { native } from '../../video-post/__tests__/fake-native';
import { closeCloudDownloads } from '../../../lib/attempts/cloud-downloads';

// What a video that waits says and does. Its length and the iCloud queue are in `import-wizard`'s
// `use-sorting-source.test.tsx`.

const linked = clipOf('one', { bytes: 1, link: 'here', version: 'first' });

beforeEach(() => {
  startSorting();
  phoneLibrary.uri.mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  closeCloudDownloads(phoneLibrary.archive);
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

it('opens it anew after an edit, and says when it is gone from the phone', async () => {
  const { asked } = phoneLibrary;
  const linked = clipOf('one', { bytes: 1, link: 'here', version: 'first' });
  const shows = await show(linked);
  await act(async () => asked[0].opens('file:///photos/one.mp4'));
  await shows({ next: { ...linked, version: 'second' } });
  expect(asked[0].release).toHaveBeenCalled();
  await act(async () => asked[1].fails('gone'));
  expect(screen.getByText('This video is no longer on this phone.')).toBeTruthy();
  await press('Pick it again');
  expect(asked[2].id).toBe('one');
  cleanup();
  expect(asked[2].release).toHaveBeenCalled();
});

it('says that a file is missing, and opens it once it is there', async () => {
  const missing = clipOf('one', { missing: true });
  const shows = await show(missing);
  expect(screen.getByText('File missing')).toBeTruthy();
  phoneLibrary.uri.mockImplementation((id) => `file:///${id}.mp4`);
  await shows({ next: clipOf('one') });
  expect(playing()).toBe('file:///one.mp4');
});

it('never opens anything for an account that signed out', async () => {
  phoneLibrary.current.mockReturnValue(false);
  await show();
  expect(phoneLibrary.uri).not.toHaveBeenCalled();
});
