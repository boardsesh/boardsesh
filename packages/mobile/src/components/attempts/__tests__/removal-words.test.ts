import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
import { useTranslation } from 'react-i18next';
import { removalWords } from '../removal-words';

const MB = 1_000_000;
const own = { bytes: 300 * MB, isElsewhere: false, isLastCopy: false };
const linked = { bytes: 1, isElsewhere: true, isLastCopy: false };
const lastCopy = { bytes: 90 * MB, isElsewhere: false, isLastCopy: true };
let ask: (plan: (typeof own)[], link?: 'here' | 'gone') => { title: string; message: string };

describe('the question before a video leaves Boardsesh', () => {
  beforeEach(() => {
    const { t } = useTranslation('video');
    ask = (plan, link = 'here') => {
      const clips = plan.map((clip, index) => ({ ...clip, id: `clip-${index}` }));
      return removalWords(
        clips,
        clips.map(({ id }) => ({ id, link })),
        t,
      );
    };
  });

  it('says that one in their photos stays there', () => {
    expect(ask([linked])).toEqual({
      title: 'Remove this video?',
      message: 'It stays in your photos and only leaves Boardsesh.',
    });
  });

  it('does not say that it stays when it may be gone from there already', () => {
    expect(ask([linked], 'gone').message).toBe('1 linked video leaves Boardsesh. Nothing in your photos is deleted.');
  });

  it('says plainly that one that only this phone has is gone for good', () => {
    const { title, message } = ask([own]);
    expect(title).toBe('Remove this video?');
    expect(message).toContain('the only copy Boardsesh has (300 MB)');
    expect(message).toContain('gone for good');
    expect(message).not.toContain('photos');
  });

  it('says so too when the one in their photos was not found', () => {
    expect(ask([lastCopy]).message).toMatch(/^The copy in Boardsesh \(90 MB\) is deleted for good\..*only one left\.$/);
  });

  it('counts each kind when there are more', () => {
    const { title, message } = ask([own, own, linked]);
    expect(title).toBe('Remove 3 videos?');
    expect(message).toMatch(/^2 videos \(600 MB\) are deleted from this phone for good\..*1 linked video leaves/);
  });
});
