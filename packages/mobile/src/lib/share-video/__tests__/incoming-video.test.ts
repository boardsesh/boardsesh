import { describe, expect, it } from 'vitest';
import type { ShareIntentFile } from 'expo-share-intent';
import { incomingVideo } from '../incoming-video';

const file = (changes: Partial<ShareIntentFile>): ShareIntentFile => ({
  fileName: 'IMG_1.MOV',
  mimeType: 'video/quicktime',
  path: 'content://media/1',
  size: 42,
  width: null,
  height: null,
  duration: null,
  ...changes,
});

describe('incomingVideo', () => {
  it('is the one video that was shared', () => {
    expect(incomingVideo([file({})])).toEqual({
      kind: 'one',
      path: 'content://media/1',
      bytes: 42,
      mimeType: 'video/quicktime',
    });
  });

  it.each([
    ['two videos', [file({}), file({})]],
    ['a video and a photo', [file({ mimeType: 'image/jpeg' }), file({})]],
  ])('does not choose between %s', (_what, shared) => {
    expect(incomingVideo(shared)).toEqual({ kind: 'several' });
  });

  it.each([
    ['a link or text', null],
    ['nothing', []],
    ['a photo', [file({ mimeType: 'image/jpeg' })]],
    // Android does not always say what it is.
    ['a file of no kind', [file({ mimeType: null as unknown as string })]],
  ])('is none of its business for %s', (_what, shared) => {
    expect(incomingVideo(shared)).toBeNull();
  });
});
