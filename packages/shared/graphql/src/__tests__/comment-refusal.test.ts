import { describe, expect, it } from 'vitest';
import { readCommentRefusal } from '../errors';

const answer = (code?: string) => ({ response: { errors: [{ message: 'No', extensions: code ? { code } : null }] } });

describe('why a comment was refused', () => {
  it.each([
    ['COMMENT_WORDS_REFUSED', 'words'],
    ['CLIMB_VIDEO_COMMENTS_OFF', 'off'],
    ['CLIMB_VIDEO_POSTING_STOPPED', 'stopped'],
    ['CLIMB_VIDEO_RULES', 'rules'],
  ])('%s', (code, refusal) => {
    expect(readCommentRefusal(answer(code))).toBe(refusal);
  });

  it('knows nothing about any other error', () => {
    for (const error of [answer('RATE_LIMITED'), answer(), new Error('COMMENT_WORDS_REFUSED'), null, 'no']) {
      expect(readCommentRefusal(error)).toBeNull();
    }
  });
});
