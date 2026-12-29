import { Platform } from 'react-native';

// An Android library opening can still be a content URI. Match the on-device
// providers in video-intake's VideoPlace.kt, excluding cloud picker links.
export function localVideo(uri: string): boolean {
  if (uri.startsWith('file:///')) {
    return true;
  }
  if (Platform.OS !== 'android') {
    return false;
  }
  return (
    /^content:\/\/media\/[^/]+\/video\/media\/\d+$/.test(uri) ||
    /^content:\/\/media\/(?:picker|picker_get_content)\/\d+\/com\.android\.providers\.media\.photopicker\/media\/\d+$/.test(
      uri,
    ) ||
    /^content:\/\/com\.android\.(?:providers\.(?:media|downloads)|externalstorage)\.documents\//.test(uri)
  );
}
