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

  // The server has no code for these. They stand like this in `social/comments.ts`, `comment-target.ts` and
  // `entity-validation.ts`.
  it.each([
    ['Content not available', 'gone'],
    ['Tick not found', 'gone'],
    ['Session not found', 'gone'],
    ['Playlist not found', 'gone'],
    ['Climb not found in playlist', 'gone'],
    ['Climb not found', 'gone'],
    ['Board not found', 'gone'],
    ['Gym not found', 'gone'],
    ['Parent comment not found', 'parentGone'],
    ['Cannot reply to a deleted comment', 'parentGone'],
  ])('%s', (message, refusal) => {
    expect(readCommentRefusal({ response: { errors: [{ message }] } })).toBe(refusal);
  });

  it('knows nothing about any other error', () => {
    for (const error of [answer('RATE_LIMITED'), answer(), new Error('COMMENT_WORDS_REFUSED'), null, 'no']) {
      expect(readCommentRefusal(error)).toBeNull();
    }
  });
});
