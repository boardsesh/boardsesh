import { expect, it, vi } from 'vitest';

vi.mock('expo-file-system', () => {
  type Place = string | { uri: string };
  class Entry {
    readonly uri: string;
    constructor(...parts: Place[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
  }
  return {
    Directory: Entry,
    File: Entry,
    Paths: { document: { uri: 'file:///data/files' }, cache: { uri: 'file:///data/cache' } },
  };
});

import { keptVideo } from '../kept-videos';

it("keeps a video under the app's documents folder", () => {
  // Android's `filesDir`. The native uploader takes nothing from outside it (`relativePath` in PartUploadModule.kt),
  // so from the cache folder it would refuse every video.
  expect(keptVideo('alex', 'one.mp4').uri).toBe('file:///data/files/video-posts/alex/one.mp4');
});
