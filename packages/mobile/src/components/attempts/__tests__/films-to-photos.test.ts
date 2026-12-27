import { expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  os: 'ios',
  version: '27.0' as string | number,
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
import { filmsGoToPhotos } from '../films-to-photos';

it.each([
  ['an iPhone', { os: 'ios', version: '17.0' }, true],
  ['Android 10', { os: 'android', version: 29 }, true],
  ['Android 9, which would need access to every file', { os: 'android', version: 28 }, false],
  ['an app without the native part', { library: null }, false],
])('goes by the phone: %s', (_name, change, isSaved) => {
  Object.assign(phone, { os: 'ios', version: '27.0', library: {} }, change);
  expect(filmsGoToPhotos()).toBe(isSaved);
});
