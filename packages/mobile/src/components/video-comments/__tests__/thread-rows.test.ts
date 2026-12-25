import { describe, expect, it } from 'vitest';
import { comment } from '../../../dev/fixtures/comments';
import { threadRows, type Replies } from '../thread-rows';

const NOBODY: ReadonlySet<string> = new Set();
const first = comment({ uuid: 'a', replyCount: 2 });
const second = comment({ uuid: 'b' });
const newer = comment({ uuid: 'a2', parentCommentUuid: 'a' });
const older = comment({ uuid: 'a1', parentCommentUuid: 'a' });
const here = (...comments: Replies['comments'] & object): Replies => ({ comments, hasFailed: false });
const read = (replies: [string, Replies][] = [], gone = NOBODY, comments = [first, second]) =>
  threadRows(comments, new Map(replies), gone).map((row) =>
    row.kind === 'comment' ? `${row.comment.uuid}${row.isReply ? ' under it' : ''}` : `${row.count} ${row.state}`,
  );

describe('the comments as one list', () => {
  it('says how many replies there are, and opens them in the order they were written', () => {
    expect(read()).toEqual(['a', '2 closed', 'b']);
    expect(read([['a', { comments: undefined, hasFailed: false }]])).toEqual(['a', '2 loading', 'b']);
    expect(read([['a', { comments: undefined, hasFailed: true }]])).toEqual(['a', '2 failed', 'b']);
    expect(read([['a', here(newer, older)]])).toEqual(['a', 'a1 under it', 'a2 under it', '2 open', 'b']);
  });

  it('leaves out what they reported, at once, and with it the replies under it', () => {
    expect(read([['a', here(newer, older)]], new Set(['a1']))).toEqual(['a', 'a2 under it', '1 open', 'b']);
    expect(read([['a', here(newer, older)]], new Set(['a']))).toEqual(['b']);
  });

  it('keeps an empty place while there are replies under it', () => {
    const empty = comment({ uuid: 'a', isDeleted: true, body: null, replyCount: 1 });
    expect(read([], NOBODY, [empty])).toEqual(['a', '1 closed']);
    expect(read([['a', here(newer)]], new Set(['a2']), [empty])).toEqual([]);
  });

  it('shows one that is on two pages only once', () => {
    expect(read([], NOBODY, [first, second, second])).toEqual(['a', '2 closed', 'b']);
  });
});
