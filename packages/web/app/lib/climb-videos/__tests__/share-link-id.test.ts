import { describe, expect, it } from 'vite-plus/test';
import { videoIdFromSearch } from '../share-link-id';

const VIDEO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('the id of a share link', () => {
  it('takes one lower-case UUID, whatever else rides along', () => {
    expect(videoIdFromSearch(`?id=${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(videoIdFromSearch(`?utm_source=whatsapp&id=${VIDEO_ID}`)).toBe(VIDEO_ID);
  });

  it.each([
    ['no id', ''],
    ['an empty id', '?id='],
    ['an upper-case id', `?id=${VIDEO_ID.toUpperCase()}`],
    ['two ids', `?id=${VIDEO_ID}&id=${VIDEO_ID}`],
    ['a path in the id', `?id=${VIDEO_ID}/../x`],
    ['something else', '?id=not-a-uuid'],
  ])('reads %s as no video at all', (_label, search) => {
    expect(videoIdFromSearch(search)).toBeNull();
  });
});
