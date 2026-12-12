import { describe, expect, it } from 'vitest';
import { BOARDSESH_RECOMMENDATIONS_USER_ID } from '../playlist-cover-grade';
import {
  STAMP_COUNT_MAX_CHARS,
  compactSaveCount,
  decimalSeparatorFor,
  playlistStampLabel,
  playlistStampProps,
} from '../playlist-stamp';

const SAM = { creatorId: 'sam', creatorName: 'Sam', creatorAvatarUrl: 'https://cdn/sam.jpg' };
const SHELF = { viewerId: 'me', showFace: true };

describe('playlistStampProps', () => {
  it('shows someone else’s face and the count', () => {
    expect(playlistStampProps({ ...SAM, saveCount: 24 }, SHELF)).toEqual({
      stampCreatorName: 'Sam',
      stampCreatorAvatarUrl: 'https://cdn/sam.jpg',
      stampSaveCount: 24,
    });
  });

  it('shows their face alone at 0 saves, with a null picture for the monogram', () => {
    expect(playlistStampProps({ ...SAM, creatorAvatarUrl: undefined, saveCount: 0 }, SHELF)).toEqual({
      stampCreatorName: 'Sam',
      stampCreatorAvatarUrl: null,
    });
  });

  it('shows only the count on your own public list once others saved it, and nothing at 0', () => {
    const own = { ...SAM, creatorId: 'me' };
    expect(playlistStampProps({ ...own, saveCount: 3, isPublic: true }, SHELF)).toEqual({ stampSaveCount: 3 });
    expect(playlistStampProps({ ...own, saveCount: 0, isPublic: true }, SHELF)).toEqual({});
  });

  it('shows nothing on a private list, even with saves', () => {
    expect(playlistStampProps({ ...SAM, creatorId: 'me', saveCount: 9, isPublic: false }, SHELF)).toEqual({});
    // Someone else's private list (a shared link): the face, never a count.
    expect(playlistStampProps({ ...SAM, saveCount: 9, isPublic: false }, SHELF)).toEqual({
      stampCreatorName: 'Sam',
      stampCreatorAvatarUrl: 'https://cdn/sam.jpg',
    });
  });

  it('shows only the count on a Boardsesh list', () => {
    const boardsesh = { creatorId: BOARDSESH_RECOMMENDATIONS_USER_ID, creatorName: 'Boardsesh', saveCount: 41 };
    expect(playlistStampProps(boardsesh, SHELF)).toEqual({ stampSaveCount: 41 });
    expect(playlistStampProps({ ...boardsesh, saveCount: 0 }, SHELF)).toEqual({});
  });

  it('shows no face on a shelf of one creator’s lists', () => {
    expect(playlistStampProps({ ...SAM, saveCount: 5 }, { viewerId: 'me', showFace: false })).toEqual({
      stampSaveCount: 5,
    });
    expect(playlistStampProps({ ...SAM, saveCount: 0 }, { viewerId: 'me', showFace: false })).toEqual({});
  });

  it('shows no count when the document has none (offline)', () => {
    expect(playlistStampProps({ ...SAM, saveCount: undefined }, { viewerId: null, showFace: false })).toEqual({});
    expect(playlistStampProps({ ...SAM, saveCount: null }, SHELF)).toEqual({
      stampCreatorName: 'Sam',
      stampCreatorAvatarUrl: 'https://cdn/sam.jpg',
    });
  });

  it('treats a signed-out viewer as nobody’s owner', () => {
    expect(playlistStampProps({ ...SAM, saveCount: 2 }, { viewerId: null, showFace: true }).stampCreatorName).toBe(
      'Sam',
    );
  });
});

describe('compactSaveCount', () => {
  it.each([
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '1k'],
    [1240, '1.2k'],
    [9949, '9.9k'],
    [9960, '10k'],
    [12_400, '12k'],
    [999_400, '999k'],
    [999_600, '1M'],
    [1_250_000, '1.3M'],
    [45_000_000, '45M'],
  ])('%i reads %s', (count, text) => {
    expect(compactSaveCount(count)).toBe(text);
  });

  it(`never prints more than ${STAMP_COUNT_MAX_CHARS} characters`, () => {
    for (let count = 0; count < 2_000_000_000; count = Math.floor(count * 1.37) + 1) {
      expect(compactSaveCount(count).length, String(count)).toBeLessThanOrEqual(STAMP_COUNT_MAX_CHARS);
    }
  });

  it('uses the locale’s decimal mark', () => {
    expect(compactSaveCount(1240, ',')).toBe('1,2k');
    expect(decimalSeparatorFor('de')).toBe(',');
    expect(decimalSeparatorFor('en-US')).toBe('.');
  });
});

describe('playlistStampLabel', () => {
  const t = (key: string, options: Record<string, string>) => `${key} ${JSON.stringify(options)}`;

  it('reads the full count and the name', () => {
    expect(playlistStampLabel({ stampCreatorName: 'Sam', stampSaveCount: 1240 }, t, 'en-US')).toBe(
      'save.stampSavedMadeBy {"saves":"1,240","name":"Sam"}',
    );
    expect(playlistStampLabel({ stampSaveCount: 24 }, t, 'en-US')).toBe('save.stampSaved {"saves":"24"}');
    expect(playlistStampLabel({ stampCreatorName: 'Sam' }, t, 'en-US')).toBe('save.stampMadeBy {"name":"Sam"}');
    expect(playlistStampLabel({}, t, 'en-US')).toBeNull();
  });
});
