import { Paths } from 'expo-file-system';
import { discardVideo } from '../video-compare/comparison-store';

/** Only a file in the app's cache folder. Whatever else a picker names stays. */
export function discardCachedVideo(uri: string) {
  const cache = Paths.cache.uri.replace(/\/?$/, '/');
  if (uri.startsWith(cache) && !/\.\.|%2e/i.test(uri)) {
    discardVideo(uri);
  }
}
