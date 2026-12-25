import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

vi.mock('expo-file-system', async () => (await import('./fake-phone')).fileSystem);
vi.mock('react-native', async () => (await import('./fake-phone')).reactNative);

import { MAX_BYTES } from '../../video-post/video-post';
import { EXTENSION_FOLDER, LARGEST_SHARED, LEAVE_FREE } from '../shared-video-files';

const patch = readFileSync(new URL('../../../../../../patches/expo-share-intent@9.0.0.patch', import.meta.url), 'utf8');
const setInSwift = (name: string) =>
  new RegExp(`static let ${name} = "?([\\w-]+)"?`).exec(patch)?.[1].replaceAll('_', '');

it('has the same limits and the same folder in the share extension as in the app', () => {
  expect(setInSwift('largestVideoBytes')).toBe(String(LARGEST_SHARED));
  expect(setInSwift('leaveFreeBytes')).toBe(String(LEAVE_FREE));
  expect(setInSwift('sharedVideosFolder')).toBe(EXTENSION_FOLDER);
});

it('takes in more than we upload, because a large video is made smaller first', () => {
  expect(LARGEST_SHARED).toBeGreaterThan(MAX_BYTES);
});
