// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  os: 'ios',
  version: '27.0' as string | number,
  isOn: true as boolean | undefined,
  library: {} as object | null,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
    get Version() {
      return phone.version;
    },
  },
}));
vi.mock('../../../../modules/video-intake/src/library', () => ({
  get videoLibrary() {
    return phone.library;
  },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'video-links' ? phone.isOn : undefined),
}));
import { useFilmsToPhotos } from '../use-films-to-photos';

it.each([
  ['an iPhone', { os: 'ios', version: '17.0' }, true],
  ['Android 10', { os: 'android', version: 29 }, true],
  ['Android 9, which would need access to every file', { os: 'android', version: 28 }, false],
  ['a flag that is off', { isOn: false }, false],
  ['a flag that is not known yet', { isOn: undefined }, false],
  ['an app without the native part', { library: null }, false],
])('goes by the phone and the flag: %s', (_name, change, isSaved) => {
  Object.assign(phone, { os: 'ios', version: '27.0', isOn: true, library: {} }, change);
  expect(renderHook(useFilmsToPhotos).result.current).toBe(isSaved);
});
