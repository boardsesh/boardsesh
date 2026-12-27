// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { approvedLog, clip, list, open, phone, Saved, select, tap } from './send-batch-harness';
import { appGoes, pressBack } from './fake-native';

describe('sharing saved videos', () => {
  it('keeps the saved range separate from the posting minute across reviews', () => {
    const savedTrim = { startMs: 24_000, endMs: 98_000 };
    render(<Saved clips={[clip('a', { durationMs: 120_000, coverMs: 40_000, ...savedTrim })]} />);
    tap('Choose sends to post');
    tap('Review send for beta');
    const source = phone.editor.mock.lastCall?.[0].archive;
    if (!source || source.batch?.kind !== 'select') {
      throw new Error('Expected the editor');
    }
    expect(source.savedTrim).toEqual(savedTrim);
    expect(source.edit.trim).toEqual({ startMs: 38_000, endMs: 98_000 });
    const { add } = source.batch;
    const trim = { startMs: 24_000, endMs: 84_000 };
    act(() => add({ ...source.edit, trim }, approvedLog('a')));
    tap('Review send for beta');
    expect(phone.editor.mock.lastCall?.[0].archive).toMatchObject({ savedTrim, edit: { trim } });
    expect(phone.queue).not.toHaveBeenCalled();
  });

  it('hides the entry without access or when there are no eligible sends', () => {
    phone.canPost = false;
    const view = render(<Saved />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.canPost = true;
    view.rerender(<Saved clips={list.slice(3)} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('starts empty and requires a separate confirmation after each edit is approved', async () => {
    open();
    expect(screen.getAllByText('Review send for beta')).toHaveLength(3);
    tap('Post selected (0)');
    expect(phone.confirm).not.toHaveBeenCalled();
    select();
    expect(screen.getByText('a cover 5500')).toBeTruthy();
    expect(screen.getByText(/0:02.0 – 0:10.0/)).toBeTruthy();
    expect(screen.getByText(/Another video for this climb/)).toBeTruthy();
    select(1);
    expect(phone.queue).not.toHaveBeenCalled();
    phone.confirm.mockResolvedValueOnce(false);
    await act(async () => {
      tap('Post selected (2)');
    });
    expect(phone.queue).not.toHaveBeenCalled();
    await act(async () => {
      tap('Post selected (2)');
    });
    expect(phone.queue).toHaveBeenCalledOnce();
    const [{ selected, generation }] = phone.queue.mock.calls[0];
    expect(generation).toBe(42);
    expect(selected.map((item) => item.attempt.id)).toEqual(['a', 'b']);
  });
  it('asks for confirmation after the rules close and never posts solely on agreement', async () => {
    phone.accepted = false;
    const page = open();
    select();
    tap('Post selected (1)');
    expect(phone.ask).toHaveBeenCalledOnce();
    expect(phone.confirm).not.toHaveBeenCalled();
    phone.accepted = true;
    phone.confirm.mockResolvedValue(false);
    page.rerender(<Saved />);
    await act(async () => phone.ask.mock.calls[0][0]());
    expect(phone.confirm).toHaveBeenCalledOnce();
    expect(phone.queue).not.toHaveBeenCalled();
  });
  it('drops approval for a changed edit and ignores an old confirmation after access loss', async () => {
    const page = open();
    select();
    page.rerender(<Saved clips={[clip('a', { endMs: 7500 })]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    select();
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    tap('Post selected (1)');
    phone.canPost = false;
    page.rerender(<Saved />);
    await act(async () => answer.resolve(true));
    expect(phone.queue).not.toHaveBeenCalled();
  });
  it('keeps all cards still on progress and updates only the retried send on a new queue ID', async () => {
    const page = open();
    select();
    phone.posts = [{ id: 'initial', uri: 'kept', percent: 10 }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], on: await selected[0].log.settle(), postId: 'initial', queueUri: 'kept' }),
    );
    await act(async () => tap('Post selected (1)'));
    const [rows, renderItem] = phone.list.mock.lastCall!;
    phone.still.mockClear();
    phone.list.mockClear();
    const update = (id: string, percent: number) => {
      phone.posts = [
        { id, uri: 'kept', percent },
        { id: 'unrelated', uri: 'other' },
      ];
      act(() => phone.notify.forEach((listener) => listener()));
    };
    update('initial', 75);
    expect(phone.list).not.toHaveBeenCalled();
    page.rerender(<Saved />);
    expect(phone.list.mock.lastCall?.[0]).toBe(rows);
    expect(phone.list.mock.lastCall?.[1]).toBe(renderItem);
    page.rerender(<Saved clips={list.map((item) => ({ ...item }))} />);
    expect(phone.still).not.toHaveBeenCalled();
    page.rerender(
      <Saved clips={list.map((item) => ({ ...item, postId: item.id === 'a' ? 'initial' : item.postId }))} />,
    );
    expect(phone.still.mock.calls).toEqual([['a']]);
    phone.still.mockClear();
    update('retry', 0);
    expect(phone.still.mock.calls).toEqual([['a']]);
    tap('View post and sharing options');
    expect(phone.editor.mock.lastCall?.[0].archive?.batch).toMatchObject({
      kind: 'queued',
      id: 'retry',
      log: { uuid: 'log-a' },
    });
  });

  it('shows the current post on retry and no stale sharing action after removal', async () => {
    const page = open();
    select();
    phone.posts = [{ id: 'initial', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], on: await selected[0].log.settle(), postId: 'initial', queueUri: 'kept' }),
    );
    await act(async () => {
      tap('Post selected (1)');
    });
    phone.posts = [{ id: 'retry', uri: 'kept' }];
    page.rerender(<Saved />);
    tap('View post and sharing options');
    const source = phone.editor.mock.lastCall?.[0].archive;
    expect(source?.batch).toMatchObject({
      kind: 'queued',
      id: 'retry',
      log: { uuid: 'log-a' },
    });
    expect(source?.edit.trim).toEqual({ startMs: 2000, endMs: 10000 });
    phone.posts = [];
    act(() => phone.notify.forEach((listener) => listener()));
    expect(screen.queryByText('View post and sharing options')).toBeNull();
    expect(screen.getByText(/left the queue/)).toBeTruthy();
    expect(screen.queryByText(/Queued 1/)).toBeNull();
    expect(phone.queue).toHaveBeenCalledOnce();
  });
  it('reopens the exact approved edit without adding the starter stickers again', () => {
    open();
    select();
    expect(phone.editor.mock.lastCall?.[0].archive?.batch).toMatchObject({ revisiting: false });
    tap('Review send for beta');
    const source = phone.editor.mock.lastCall?.[0].archive;
    expect(source?.batch).toMatchObject({ revisiting: true });
    expect(source?.edit.coverAtMs).toBe(5500);
  });
  it('cancels a pending confirmation even after the screen regains focus', async () => {
    const page = open();
    select();
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    tap('Post selected (1)');
    phone.focused = false;
    page.rerender(<Saved />);
    phone.focused = true;
    page.rerender(<Saved />);
    await act(async () => answer.resolve(true));
    expect(phone.queue).not.toHaveBeenCalled();
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
  });
  it('keeps Back inside a busy batch and cancels unfinished copies on backgrounding', async () => {
    open();
    select();
    const waiting = Promise.withResolvers<void>();
    phone.queue.mockReturnValue(waiting.promise);
    tap('Post selected (1)');
    await waitFor(() => expect(phone.queue).toHaveBeenCalledOnce());
    const [{ signal }] = phone.queue.mock.calls[0];
    pressBack();
    expect(signal.aborted).toBe(false);
    expect(screen.getByText('Stop adding videos')).toBeTruthy();
    appGoes('background');
    expect(signal.aborted).toBe(true);
    await act(async () => waiting.resolve());
  });

  it('takes a send out of the selection once its video was changed, and waits for a new yes', () => {
    open();
    select();
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    tap('Review send for beta');
    const batch = phone.editor.mock.lastCall?.[0].archive?.batch;
    if (batch?.kind !== 'select') {
      throw new Error('Expected the edit screen');
    }
    act(() => batch.takeBack());
    expect(screen.queryByText('Post selected (1)')).toBeNull();
    expect(phone.queue).not.toHaveBeenCalled();
  });
});
