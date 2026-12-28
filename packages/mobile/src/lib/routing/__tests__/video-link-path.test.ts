import { describe, expect, it } from 'vitest';
import { isVideoId, videoIdFromLinkPath, videoLinkPath } from '../video-link-path';
import { VIDEO_ID } from './read-only-route-corpus';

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
    ['nothing', ''],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_label, value) => {
    expect(isVideoId(value)).toBe(false);
  });
});

describe('videoIdFromLinkPath', () => {
  it('reads the id out of the one form there is', () => {
    expect(videoIdFromLinkPath(videoLinkPath(VIDEO_ID))).toBe(VIDEO_ID);
  });

  it.each([
    ['no query', '/video'],
    ['an empty id', '/video?id='],
    ['an upper-case id', `/video?id=${VIDEO_ID.toUpperCase()}`],
    ['a garbage id', '/video?id=evil.example'],
    ['a second parameter', `/video?id=${VIDEO_ID}&next=//evil.example`],
    ['a parameter in front', `/video?a=1&id=${VIDEO_ID}`],
    ['the id twice', `/video?id=${VIDEO_ID}&id=${VIDEO_ID}`],
    ['another name', `/video?vid=${VIDEO_ID}`],
    ['a fragment', `/video?id=${VIDEO_ID}#t=3`],
    ['a trailing slash', `/video/?id=${VIDEO_ID}`],
    ['an encoded question mark', `/video%3Fid=${VIDEO_ID}`],
    ['a double-encoded dash in the id', `/video?id=${VIDEO_ID.replace('-', '%252D')}`],
    ['an encoded ampersand after it', `/video?id=${VIDEO_ID}%26next=x`],
    ['a protocol-relative prefix', `//evil.example/video?id=${VIDEO_ID}`],
    ['an absolute URL', `https://evil.example/video?id=${VIDEO_ID}`],
    ['a backslash in front', `\\video?id=${VIDEO_ID}`],
    ['a backslash prefix', `/\\evil.example/video?id=${VIDEO_ID}`],
    ['a locale prefix', `/es/video?id=${VIDEO_ID}`],
    ['a group folder', `/(tabs)/video?id=${VIDEO_ID}`],
    ['a dot segment', `/./video?id=${VIDEO_ID}`],
    ['upper case route', `/Video?id=${VIDEO_ID}`],
    ['a leading tab', `\t/video?id=${VIDEO_ID}`],
    ['a trailing newline', `/video?id=${VIDEO_ID}\n`],
    ['null', null],
  ])('refuses %s', (_label, href) => {
    expect(videoIdFromLinkPath(href)).toBeNull();
  });
});
