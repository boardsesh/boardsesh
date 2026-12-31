import { describe, expect, it } from 'vitest';
import { isVideoId } from '../video-id';

const VIDEO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('isVideoId', () => {
  it('takes a lower-case UUID', () => {
    expect(isVideoId(VIDEO_ID)).toBe(true);
  });

  it.each([
    ['upper case', VIDEO_ID.toUpperCase()],
    ['braces', `{${VIDEO_ID}}`],
    ['no dashes', VIDEO_ID.replaceAll('-', '')],
    ['a space after it', `${VIDEO_ID} `],
    ['a newline after it', `${VIDEO_ID}\n`],
    ['one character short', VIDEO_ID.slice(1)],
    ['a letter past f', VIDEO_ID.replace('a', 'g')],
    ['an encoded dash', VIDEO_ID.replace('-', '%2D')],
    ['a path after it', `${VIDEO_ID}/../x`],
    ['nothing', ''],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_label, value) => {
    expect(isVideoId(value)).toBe(false);
  });
});
