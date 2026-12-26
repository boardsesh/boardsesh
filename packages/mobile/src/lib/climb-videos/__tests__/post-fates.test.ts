import { describe, expect, it, vi } from 'vitest';
import type { ClimbVideo } from '../../video-post/climb-video-requests';
import { createPostFates, type AskOwnPost } from '../post-fates';
import { createPostNames } from '../post-names';
import { createPostProofs } from '../post-proofs';
import { myRow, row } from './fixture';

const settled = () => new Promise((resolve) => setTimeout(resolve));
const MINUTE = 60_000;

/** `sent`: the ones this phone posted itself. */
function fates(answers: Record<string, ClimbVideo | null | undefined | Error> = {}, sent = Object.keys(answers)) {
  const clock = { now: 0 };
  const kept = new Map<string, string>();
  const storage = {
    getString: (key: string) => kept.get(key),
    set: (key: string, value: unknown) => void kept.set(key, String(value)),
  };
  const open = () =>
    createPostFates(
      () => clock.now,
      createPostProofs(() => storage),
      createPostNames(() => storage),
    );
  const store = open();
  store.sentHere(sent);
  const ask = vi.fn<AskOwnPost>(async (id) => {
    const answer = answers[id];
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  });
  const look = async (...ids: string[]) => {
    store.look(ids, ask);
    await settled();
  };
  return { store, ask, look, clock, open };
}

describe('what became of a post', () => {
  it('is what the server says about that video: gone, or there and on which log', async () => {
    const { store, look } = fates({ deleted: null, moved: myRow({ id: 'moved', logUuid: 'log-2' }) });
    await look('deleted', 'moved');
    expect(store.get('deleted')).toEqual({ id: 'deleted', kind: 'gone' });
    expect(store.get('moved')).toMatchObject({ kind: 'there', row: { logUuid: 'log-2' } });
  });

  it('stays unknown when nobody could say, and is asked again after a minute', async () => {
    const answers: Record<string, ClimbVideo | null | undefined | Error> = { a: undefined, b: new Error('offline') };
    const { store, ask, look, clock } = fates(answers);
    await look('a', 'b');
    expect([store.get('a'), store.get('b')]).toEqual([undefined, undefined]);
    await look('a', 'b');
    expect(ask).toHaveBeenCalledTimes(2);
    clock.now = MINUTE;
    answers.a = null;
    await look('a', 'b');
    expect(ask).toHaveBeenCalledTimes(4);
    expect(store.get('a')?.kind).toBe('gone');
  });

  it('is asked for once in a quarter of an hour, however many rows want to know', async () => {
    const { ask, look, clock } = fates({ a: null });
    await look('a', 'a');
    await look('a');
    clock.now = 15 * MINUTE - 1;
    await look('a');
    expect(ask).toHaveBeenCalledTimes(1);
    clock.now = 15 * MINUTE;
    await look('a');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('is heard from every list as well, which then nobody has to ask for', async () => {
    const { store, ask, look } = fates();
    store.hear([myRow({ id: 'mine', logUuid: 'log-1' }), myRow({ id: 'none', logUuid: null })]);
    store.hear([myRow({ id: 'gone', state: 'REMOVED', logUuid: null }), row({ id: 'kims', logUuid: 'log-3' })]);
    await look('mine', 'none');
    expect(ask).not.toHaveBeenCalled();
    expect([store.get('mine')?.kind, store.get('none')?.kind, store.get('gone')?.kind]).toEqual([
      'there',
      'there',
      'gone',
    ]);
    expect(store.get('kims')).toBeUndefined();
  });

  it('is not gone any more once an older server lists it, though that says nothing about its log', async () => {
    const { store, look } = fates({ a: null });
    await look('a');
    store.hear([myRow({ id: 'a', logUuid: undefined })]);
    expect(store.get('a')).toBeUndefined();
  });

  it('is told once, and not again while the answer is the same', async () => {
    const { store, look } = fates({ a: null });
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    await look('a');
    store.hear([myRow({ id: 'b', logUuid: 'log-1' })]);
    store.hear([myRow({ id: 'b', logUuid: 'log-1' })]);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    store.clear();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('is never carried over to the next account, not even by an answer that was on its way', async () => {
    const { store, look } = fates({ a: null });
    store.look(['b', 'c'], async (id) => myRow({ id }));
    store.clear();
    await settled();
    expect([store.get('b'), store.get('c')]).toEqual([undefined, undefined]);
    store.sentHere(['a']);
    await look('a');
    expect(store.get('a')?.kind).toBe('gone');
    store.clear();
    expect(store.get('a')).toBeUndefined();
  });
});

describe('a video that the server doesn’t have', () => {
  const DAY = 24 * 60 * MINUTE;

  it('tells nothing to a phone that never saw it there: another phone may still have to send it', async () => {
    const { store, look, clock } = fates({ a: null }, []);
    await look('a');
    expect(store.get('a')).toBeUndefined();
    clock.now = 30 * DAY - 1;
    await look('a');
    expect(store.get('a')).toBeUndefined();
    clock.now = 30 * DAY + 15 * MINUTE;
    await look('a');
    expect(store.get('a')?.kind).toBe('gone');
  });

  it('was deleted when this phone saw it there before, also in an earlier start of the app', async () => {
    const { store, ask, open } = fates({ a: null }, []);
    store.hear([myRow({ id: 'a' })]);
    const next = open();
    next.look(['a'], ask);
    await settled();
    expect(next.get('a')?.kind).toBe('gone');
  });

  it('was deleted when it was there the last time this phone asked', async () => {
    const answers: Record<string, ClimbVideo | null> = { a: myRow({ id: 'a' }) };
    const { store, look, clock } = fates(answers, []);
    await look('a');
    answers.a = null;
    clock.now = 15 * MINUTE;
    await look('a');
    expect(store.get('a')?.kind).toBe('gone');
  });

  it('was not there yet when it was only on its way, and is nowhere again when that is taken back', async () => {
    const answers: Record<string, ClimbVideo | null> = { a: myRow({ id: 'a', state: 'PROCESSING' }) };
    const { store, look, clock } = fates(answers, []);
    store.hear([myRow({ id: 'a', state: 'UPLOADING', logUuid: undefined })]);
    await look('a');
    expect(store.get('a')?.kind).toBe('there');
    answers.a = null;
    clock.now = 15 * MINUTE;
    await look('a');
    expect(store.get('a')).toBeUndefined();
  });

  it('is gone when the server says that it was taken off, whoever sent it', async () => {
    const { store, look } = fates({ a: myRow({ id: 'a', state: 'REMOVED' }) }, []);
    await look('a');
    expect(store.get('a')?.kind).toBe('gone');
  });

  // The sign-out took it back, and its attempt is still in the library when the climber is back.
  it('was deleted when this phone sent it, also after signing out and back in', async () => {
    const { store, look, open, ask } = fates({ a: null });
    store.clear();
    const next = open();
    next.look(['a'], ask);
    await look('a');
    expect([store.get('a')?.kind, next.get('a')?.kind]).toEqual(['gone', 'gone']);
  });
});

describe('a post that went up again under another id', () => {
  const names = (...pairs: [string, string][]) => new Map(pairs);

  it('is not gone by its old id, whatever the server says about that one, until its attempt has the new one', async () => {
    const { store, look, open, ask } = fates({ a: null, b: myRow({ id: 'b', state: 'REMOVED' }) });
    const heard = vi.fn();
    store.subscribe(heard);
    await look('a', 'b');
    expect([store.get('a')?.kind, store.get('b')?.kind]).toEqual(['gone', 'gone']);
    heard.mockClear();
    store.sentAgain('alex', names(['a', 'c'], ['b', 'c']));
    store.sentAgain('alex', names(['a', 'c'], ['b', 'c']));
    expect([store.get('a'), store.get('b'), heard.mock.calls.length]).toEqual([undefined, undefined, 1]);
    // Nor after a restart or for whoever signs in again.
    store.clear();
    const next = open();
    next.look(['a', 'b'], ask);
    await settled();
    expect([next.get('a'), next.get('b')]).toEqual([undefined, undefined]);
    next.renamed(['a']);
    expect([next.get('a')?.kind, next.get('b'), [...next.newNames('alex')]]).toEqual(['gone', undefined, [['b', 'c']]]);
  });

  it('is known by its newest id, and only to its own account', () => {
    const { store, open } = fates();
    store.sentAgain('alex', names(['a', 'b']));
    store.sentAgain('alex', names(['a', 'c'], ['b', 'c']));
    store.sentAgain('kim', names(['k', 'l']));
    expect([...open().newNames('alex')]).toEqual([
      ['a', 'c'],
      ['b', 'c'],
    ]);
    expect([...open().newNames('kim')]).toEqual([['k', 'l']]);
  });

  it('is forgotten with a deleted account, whatever its queue still says', () => {
    const { store, open } = fates();
    store.sentAgain('alex', names(['a', 'b']));
    store.sentAgain('kim', names(['k', 'l']));
    store.forgetAccount('alex');
    store.sentAgain('alex', names(['a', 'b']));
    expect([...open().names()]).toEqual([['k', 'l']]);
  });

  it('is kept for the last five hundred', () => {
    const { store } = fates();
    store.sentAgain('alex', new Map(Array.from({ length: 501 }, (_, at) => [`old-${at}`, `new-${at}`])));
    const kept = store.newNames('alex');
    expect([kept.size, kept.has('old-0'), kept.has('old-500')]).toEqual([500, false, true]);
  });
});

it('starts empty when what the phone kept can not be read', () => {
  const proofs = createPostProofs(() => ({ getString: () => '{"broken', set: () => {} }));
  const names = createPostNames(() => ({
    getString: () => '[["a",7],["b",{"id":"c","owner":"alex"}],3]',
    set: () => {},
  }));
  expect([proofs.isGone('a', 0), [...names.of('alex')]]).toEqual([false, [['b', 'c']]]);
});

it('tells whoever still wants to know that a list came in', () => {
  const { store } = fates();
  const heard = vi.fn();
  const stop = store.onAnswer(heard);
  store.hear([]);
  stop();
  store.hear([]);
  expect(heard).toHaveBeenCalledTimes(1);
});
