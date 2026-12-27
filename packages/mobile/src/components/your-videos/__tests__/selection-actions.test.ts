import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import {
  leftOut,
  selectionActions,
  selectionNote,
  sendsToPost,
  startsGroup,
  type SelectionAction,
  type SelectionFacts,
} from '../selection-actions';

const all: SelectionFacts = {
  canCompare: true,
  canWatch: true,
  canDraw: true,
  isSyncing: true,
  isPosted: ({ postId }) => postId !== null,
};
type Over = Parameters<typeof saved>[1];
const send = (id: string, over: Over = {}) => saved(id, { outcome: 'send', local: true, cloud: false, ...over });
const attempt = (id: string, over: Over = {}) => send(id, { outcome: 'try', ...over });
const linked: Over = { link: 'here', isKept: undefined };

describe('what can be done with what is selected', () => {
  it('is nothing for nothing', () => expect(selectionActions([], all)).toEqual([]));

  it('is everything about one video for one', () => {
    expect(selectionActions([send('a')], all)).toEqual([
      'compareBeta',
      'shareInstagram',
      'changeLog',
      'changeClimb',
      'markAttempt',
      'exportOriginal',
      'remove',
    ] satisfies SelectionAction[]);
    expect(selectionActions([attempt('a')], all)).toContain('markSend');
  });

  it('compares two attempts of one climb, and never three or two climbs', () => {
    expect(selectionActions([attempt('a'), attempt('b')], all)).toEqual([
      'compareTries',
      'changeLog',
      'changeClimb',
      'markSend',
      'remove',
    ] satisfies SelectionAction[]);
    expect(selectionActions([attempt('a'), attempt('b'), attempt('c')], all)).not.toContain('compareTries');
    expect(selectionActions([attempt('a'), attempt('b', { climbUuid: 'other' })], all)).not.toContain('compareTries');
  });

  it('marks nothing for a mix, because it would be both for some', () => {
    const actions = selectionActions([send('a'), attempt('b')], all);
    expect(actions).not.toContain('markSend');
    expect(actions).not.toContain('markAttempt');
  });

  it('files videos of two climbs under no log, but moves them to one climb', () => {
    const actions = selectionActions([send('a'), send('b', { climbUuid: 'other' })], all);
    expect(actions).not.toContain('changeLog');
    expect(actions).toContain('changeClimb');
  });

  it('leaves a posted video on its climb', () => {
    const actions = selectionActions([send('a'), send('b', { postId: 'post' })], all);
    expect(actions).not.toContain('changeClimb');
    expect(actions).toContain('changeLog');
  });

  it('offers Instagram for single attempts or a selection of reachable sends, even on the same climb', () => {
    const choices = [send('a'), send('b', { postId: 'posted' }), send('c', { ...linked, climbUuid: 'other' })];
    expect(selectionActions([attempt('a')], all)).toContain('shareInstagram');
    expect(selectionActions(choices, all)).toContain('shareInstagram');
    expect(selectionActions(choices, { ...all, canDraw: false })).not.toContain('shareInstagram');
    expect(selectionActions([...choices, attempt('d')], all)).not.toContain('shareInstagram');
    expect(selectionActions([...choices, send('d', { link: 'gone', local: false })], all)).not.toContain(
      'shareInstagram',
    );
  });

  it('needs what this climber and this build can do', () => {
    const none = { ...all, canCompare: false, canWatch: false, canDraw: false };
    expect(selectionActions([send('a')], none)).not.toEqual(expect.arrayContaining(['compareBeta']));
    expect(selectionActions([send('a')], none)).not.toContain('shareInstagram');
    expect(selectionActions([send('a'), send('b')], none)).not.toContain('compareTries');
    // Beta is what others posted. Two of their own videos need nobody else.
    expect(selectionActions([send('a')], { ...all, canWatch: false })).not.toContain('compareBeta');
  });

  it('keeps, updates and removes a copy of a video that stays in their photos', () => {
    expect(selectionActions([send('a', linked)], all)).toContain('keepCopy');
    // Nothing of ours to export, and the original is in their photos.
    expect(selectionActions([send('a', linked)], all)).not.toContain('exportOriginal');
    const kept = selectionActions([send('a', { ...linked, isKept: true, isCopyOld: true })], all);
    expect(kept).toEqual(expect.arrayContaining(['updateCopy', 'removeCopy', 'exportOriginal']));
    expect(kept).not.toContain('keepCopy');
    expect(selectionActions([send('a', { link: 'gone', local: false })], all)).not.toContain('keepCopy');
  });

  it('frees a phone copy only when the other one is checked, and only while sync is on', () => {
    const both = send('a', { cloud: true });
    expect(selectionActions([both], all)).toContain('removeRemote');
    expect(selectionActions([both], all)).not.toContain('evict');
    expect(selectionActions([{ ...both, canEvict: true }], all)).toContain('evict');
    expect(selectionActions([{ ...both, canEvict: true }], { ...all, isSyncing: false })).not.toContain('evict');
    expect(selectionActions([{ ...both, local: false }], all)).not.toContain('removeRemote');
  });

  it('offers nothing that starts with the video when it is only in storage that is not connected', () => {
    const away = send('a', { cloud: true, local: false });
    const needsVideo = ['compareBeta', 'shareInstagram', 'exportOriginal'];
    const offered = (isSyncing: boolean) =>
      selectionActions([away], { ...all, isSyncing }).filter((action) => needsVideo.includes(action));
    expect([offered(false), offered(true)]).toEqual([[], needsVideo]);
    const two = [away, send('b')];
    expect(selectionActions(two, { ...all, isSyncing: false })).not.toContain('compareTries');
    expect(selectionActions(two, all)).toContain('compareTries');
    // One in their photos is there, and one that was lost from them is not.
    expect(selectionActions([send('c', { ...linked, local: false })], all)).toContain('shareInstagram');
    expect(selectionActions([send('d', { link: 'gone', local: false })], all)).not.toContain('shareInstagram');
  });

  it('deletes only what no other phone shares', () => {
    expect(selectionActions([send('a'), send('b', { cloud: true })], all)).not.toContain('remove');
    expect(selectionActions([send('a', { transferPending: true })], all)).not.toContain('remove');
  });

  it('draws a line between the groups, and none above the first', () => {
    const actions = selectionActions([send('a')], all);
    expect(actions.filter((action, index) => startsGroup(action, actions[index - 1]))).toEqual([
      'changeLog',
      'exportOriginal',
      'remove',
    ]);
  });
});

const t = ((key: string, fields?: { count: number }) =>
  [key, fields?.count].filter((part) => part !== undefined).join(' ')) as unknown as TFunction<'video'>;

describe('Post', () => {
  it('says in the bar what it leaves out', () => {
    expect(selectionNote(t, { attempts: 1, posted: 2 }, true)).toBe(
      'yours.staysPrivate 1 · yours.isPosted 2 · yours.newest',
    );
    expect(selectionNote(t, { attempts: 0, posted: 0 }, false)).toBeUndefined();
  });

  const isPostable = ({ outcome, postId }: ReturnType<typeof saved>) => outcome === 'send' && !postId;

  it('takes the one filmed last of two videos of one send, whichever was tapped first', () => {
    const older = send('older', { recordedAt: 1 });
    const newer = send('newer', { recordedAt: 2 });
    const elsewhere = send('c', { climbUuid: 'other', recordedAt: 0 });
    for (const pair of [
      [older, newer],
      [newer, older],
    ]) {
      const { sends, isNewestOnly } = sendsToPost([...pair, elsewhere, attempt('d')], isPostable);
      expect([sends.map(({ id }) => id), isNewestOnly]).toEqual([['newer', 'c'], true]);
    }
  });
  it('takes one with a time before one that only came in last', () => {
    const known = send('known', { recordedAt: 1 });
    const unknown = send('unknown', { recordedAt: 9, undated: { sessionId: null } });
    for (const pair of [
      [known, unknown],
      [unknown, known],
    ]) {
      expect(sendsToPost(pair, isPostable).sends.map(({ id }) => id)).toEqual(['known']);
    }
  });
  it('takes all of them when each has its own climb', () => {
    const { sends, isNewestOnly } = sendsToPost([send('a'), send('c', { climbUuid: 'other' })], isPostable);
    expect([sends.length, isNewestOnly]).toEqual([2, false]);
  });
  it('is not there without a send to post', () =>
    expect(sendsToPost([attempt('a'), send('b', { postId: 'post' })], isPostable).sends).toEqual([]));
  it('explains what it leaves out, but only next to a send', () => {
    const mixed = [send('a'), send('b', { postId: 'post' }), attempt('c')];
    expect(leftOut(mixed, all.isPosted)).toEqual({ attempts: 1, posted: 1 });
    expect(leftOut([attempt('c')], all.isPosted)).toEqual({ attempts: 0, posted: 0 });
  });
});
