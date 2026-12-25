import { describe, expect, it } from 'vitest';
import { commentTrouble } from '../comment-trouble';

const refused = (code: string) => ({ response: { status: 200, errors: [{ message: 'No', extensions: { code } }] } });

describe('commentTrouble', () => {
  it.each([
    ['COMMENT_WORDS_REFUSED', 'words'],
    ['CLIMB_VIDEO_COMMENTS_OFF', 'off'],
    ['CLIMB_VIDEO_POSTING_STOPPED', 'stopped'],
    ['CLIMB_VIDEO_RULES', 'rules'],
    ['RATE_LIMITED', 'busy'],
    ['INTERNAL_SERVER_ERROR', 'failed'],
  ])('%s is %s', (code, trouble) => {
    expect(commentTrouble(refused(code))).toBe(trouble);
  });

  it('does not know the rest', () => {
    expect(commentTrouble(new TypeError('Network request failed'))).toBe('failed');
  });
});
