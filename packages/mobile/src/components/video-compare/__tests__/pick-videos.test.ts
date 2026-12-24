import { expect, it, vi } from 'vitest';
import { hasPickedVideos } from '../../../lib/picked-videos';

const phone = vi.hoisted(() => ({ whileOpen: () => {} }));
vi.mock('expo-image-picker', () => ({
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  launchImageLibraryAsync: async () => {
    phone.whileOpen();
    return { assets: [{ uri: 'one.mov' }, { uri: 'two.mov' }] };
  },
}));

import { pickVideos } from '../pick-videos';

it('says that a video is being picked before the picker writes one, so no clean-up takes it', async () => {
  let wasSaid: boolean | null = null;
  phone.whileOpen = () => {
    wasSaid = hasPickedVideos();
  };
  expect(hasPickedVideos()).toBe(false);
  expect(await pickVideos(1)).toEqual([{ uri: 'one.mov' }]);
  expect(wasSaid).toBe(true);
});
