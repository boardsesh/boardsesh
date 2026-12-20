import { describe, expect, it } from 'vitest';
import { BOARDSESH_RECOMMENDATIONS_USER_ID } from '../../playlists/playlist-cover-grade';
import { captionAngle, captionGrade, discoverCardStamp } from '../discover-card-social';

const GRADED = { coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 24 };

describe('captionGrade', () => {
  it('drops the grade beside a grade cover, which prints it', () => {
    expect(captionGrade('V3–V8', GRADED)).toBeNull();
    expect(captionGrade('V3–V8', {})).toBe('V3–V8');
    expect(captionGrade('', {})).toBeNull();
  });
});

describe('captionAngle', () => {
  it('drops the angle only when the cover’s kicker says it', () => {
    expect(captionAngle('40°', { ...GRADED, coverAngle: 40 })).toBeNull();
    expect(captionAngle('40°', GRADED)).toBe('40°');
    expect(captionAngle('40°', {})).toBe('40°');
  });
});

describe('discoverCardStamp', () => {
  const sam = {
    creatorId: 'sam',
    creatorName: 'sam_old',
    creator: { userId: 'sam', displayName: 'Sam', avatarUrl: 'https://cdn/sam.jpg' },
    saveCount: 12,
  };

  it('prefers the creator’s display name and picture', () => {
    expect(discoverCardStamp(sam, 'me')).toEqual({
      stampCreatorName: 'Sam',
      stampCreatorAvatarUrl: 'https://cdn/sam.jpg',
      stampSaveCount: 12,
    });
  });

  it('falls back to the creator name with a monogram when the document has no creator', () => {
    expect(discoverCardStamp({ ...sam, creator: undefined, saveCount: 0 }, 'me')).toEqual({
      stampCreatorName: 'sam_old',
      stampCreatorAvatarUrl: null,
    });
  });

  it('shows the count only on a Boardsesh list and your own, and no face on a one-creator shelf', () => {
    expect(discoverCardStamp({ ...sam, creatorId: BOARDSESH_RECOMMENDATIONS_USER_ID }, 'me')).toEqual({
      stampSaveCount: 12,
    });
    expect(discoverCardStamp(sam, 'sam')).toEqual({ stampSaveCount: 12 });
    expect(discoverCardStamp(sam, 'me', false)).toEqual({ stampSaveCount: 12 });
  });
});
