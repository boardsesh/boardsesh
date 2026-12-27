// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { clip, open, OPEN, phone, Saved, select, tap } from './send-batch-harness';

describe('who can watch', () => {
  const question = async (count: number) => {
    phone.confirm.mockResolvedValueOnce(false);
    await act(async () => tap(`Post selected (${count})`));
    return phone.confirm.mock.lastCall?.[0].message?.split('\n\n').slice(0, -1);
  };

  it('is asked for each video by its own log, and says the same on its card', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    open();
    select();
    select(1);
    expect(screen.getAllByText(/^Only/).map((words) => words.textContent)).toEqual([
      'Only you can watch',
      'Only your followers can watch',
    ]);
    expect(await question(2)).toEqual(['Only you can watch: Mountain a', 'Only your followers can watch: Mountain b']);
  });

  it('is said once for videos with the same people', async () => {
    open();
    select();
    select(1);
    expect(await question(2)).toEqual(['Everyone can watch: Mountain a, Mountain b']);
  });

  it('is not claimed for a log that nobody has answered about, whatever it was before', async () => {
    phone.audiences = {};
    open();
    select();
    expect(screen.queryByText(/Everyone/)).toBeNull();
    expect(await question(1)).toEqual(['Whoever can see your log can watch: Mountain a']);
    await act(async () => tap('Post selected (1)'));
    expect(phone.queue.mock.calls[0][0].selected[0].log.audience).toBe('unknown');
  });

  it('is everyone on a server where there is nothing to choose', async () => {
    Object.assign(phone, { account: { ...OPEN, enabled: false }, audiences: {} });
    open();
    select(0, { uuid: null, privacyRevision: null });
    select(1);
    expect(await question(2)).toEqual(['Everyone can watch: Mountain a, Mountain b']);
  });

  it('follows a log that was changed after they approved the video', async () => {
    const page = open();
    select();
    phone.audiences = { 'log-a': 'only_me' };
    page.rerender(<Saved />);
    expect(await question(1)).toEqual(['Only you can watch: Mountain a']);
    await act(async () => tap('Post selected (1)'));
    expect(phone.queue.mock.calls[0][0].selected[0].log.audience).toBe('only_me');
  });

  it('is asked of the server right before the question, which can know more than this phone', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'only_me' };
    open();
    select();
    select(1);
    phone.asksAgain = async (uuids) => {
      expect(uuids).toEqual(['log-a', 'log-b']);
      Object.assign(phone, { audiences: { 'log-a': 'public' }, gone: ['log-b'] });
    };
    expect(await question(2)).toEqual(['Everyone can watch: Mountain a']);
    expect(phone.confirm.mock.lastCall?.[0]).toMatchObject({ title: 'Post selected (1)' });
    phone.asksAgain = async () => void (phone.gone = ['log-a', 'log-b']);
    phone.confirm.mockClear();
    await act(async () => tap('Post selected (1)'));
    expect([phone.confirm.mock.calls, phone.queue.mock.calls]).toEqual([[], []]);
  });

  it('says on the cards at once that their logs are gone when that leaves nothing to ask', async () => {
    const page = open();
    select();
    select(1);
    const logLines = () => screen.queryAllByText(/Its log or your privacy settings changed/);
    // The cards go by the last answer until the server is asked for them as well.
    phone.asksAgain = async (uuids) => uuids.map(() => ({ isGone: true }));
    expect(logLines()).toHaveLength(0);
    await act(async () => tap('Post selected (2)'));
    expect(logLines()).toHaveLength(2);
    expect([phone.confirm.mock.calls, phone.queue.mock.calls]).toEqual([[], []]);
    phone.gone = ['log-a', 'log-b'];
    page.rerender(<Saved />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    expect(logLines()).toHaveLength(2);
    // Another log settles it.
    select(0, { uuid: 'another' });
    expect(logLines()).toHaveLength(1);
  });

  it('is asked once more when a video is cut, about its own log only', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    open();
    select();
    select(1);
    const adding = Promise.withResolvers<void>();
    phone.queue.mockReturnValueOnce(adding.promise);
    await act(async () => tap('Post selected (2)'));
    const [{ selected, isLogGood, isLogStillGood, onSkipped }] = phone.queue.mock.calls[0];
    const about: (readonly string[])[] = [];
    phone.asksAgain = async (uuids) => {
      about.push(uuids);
      return [{ audience: 'followers', isGone: false }];
    };
    // Only the server knows that the first one opened up. Its card says why at once.
    expect([isLogGood(selected[0]), await isLogStillGood(selected[0])]).toEqual([true, false]);
    act(() => onSkipped('a', 'other'));
    expect(screen.getAllByText(/Its log or your privacy settings changed/)).toHaveLength(1);
    expect(await isLogStillGood(selected[1])).toBe(true);
    expect(about).toEqual([['log-a'], ['log-b']]);
    await act(async () => adding.resolve());
  });

  it('stops asking about a video that is cut when they stop', async () => {
    open();
    select();
    const adding = Promise.withResolvers<void>();
    phone.queue.mockReturnValueOnce(adding.promise);
    await act(async () => tap('Post selected (1)'));
    const [{ selected, isLogStillGood }] = phone.queue.mock.calls[0];
    const signals: AbortSignal[] = [];
    phone.asksAgain = async (_uuids, signal) => void signals.push(signal);
    await isLogStillGood(selected[0]);
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    await act(async () => tap('Stop adding videos'));
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    await act(async () => adding.resolve());
  });

  it('goes by what the screen heard while the server was asked, when that is more', async () => {
    const page = open();
    select(0, { uuid: null });
    const adding = Promise.withResolvers<void>();
    phone.queue.mockReturnValueOnce(adding.promise);
    await act(async () => tap('Post selected (1)'));
    const [{ selected, isLogStillGood }] = phone.queue.mock.calls[0];
    expect(await isLogStillGood(selected[0])).toBe(true);
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    page.rerender(<Saved />);
    expect(await isLogStillGood(selected[0])).toBe(false);
    await act(async () => adding.resolve());
  });

  it('is no question any more when they stop it while the server is asked', async () => {
    open();
    select();
    let stopped = false;
    phone.asksAgain = (_uuids, signal) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          stopped = true;
          resolve();
        });
      });
    await act(async () => tap('Post selected (1)'));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deselect' }).disabled).toBe(true);
    await act(async () => tap('Stop adding videos'));
    expect([stopped, phone.confirm.mock.calls]).toEqual([true, []]);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
  });

  it('is asked once more for a log that opened up after the question, and the others go on', async () => {
    phone.audiences = { 'log-a': 'only_me', 'log-b': 'followers' };
    const page = open();
    select();
    select(1);
    let goesOn = () => {};
    phone.queue.mockImplementationOnce(async ({ onSkipped }) => {
      await new Promise<void>((resolve) => (goesOn = resolve));
      onSkipped('a', 'other');
    });
    await act(async () => tap('Post selected (2)'));
    const [{ selected, isLogGood }] = phone.queue.mock.calls[0];
    expect(selected.map(isLogGood)).toEqual([true, true]);
    // The other one goes the other way: whoever is left was in the question.
    phone.audiences = { 'log-a': 'public', 'log-b': 'only_me' };
    page.rerender(<Saved />);
    expect(selected.map(isLogGood)).toEqual([false, true]);
    await act(async () => goesOn());
    expect(screen.getAllByText(/Its log or your privacy settings changed/)).toHaveLength(1);
    expect(screen.queryByText(/^Skipped\. Check/)).toBeNull();
    expect(await question(2)).toEqual(['Everyone can watch: Mountain a', 'Only you can watch: Mountain b']);
  });

  const words = 'Your log didn’t save.';
  it.each([
    ['its log', 'other', 'public', /Its log or your privacy settings changed/],
    ['something else', 'other', 'only_me', /^Skipped\. Check/],
    ['an edit in their photos, whatever its log did', 'changed', 'public', /changed in your photos/],
    ['its log in the words of the server', { words }, 'public', words],
  ] as const)('is only why a video was skipped when it was: %s', async (_why, reason, now, line) => {
    phone.audiences = { 'log-a': 'only_me' };
    const page = open();
    select();
    const adding = Promise.withResolvers<void>();
    phone.queue.mockReturnValueOnce(adding.promise);
    await act(async () => tap('Post selected (1)'));
    phone.audiences = { 'log-a': now };
    page.rerender(<Saved />);
    act(() => phone.queue.mock.calls[0][0].onSkipped('a', reason));
    const lines = screen.getAllByText(/^Skipped\. Check|changed in your photos|Its log or your|Your log didn/);
    expect(lines).toEqual([screen.getByText(line)]);
    await act(async () => adding.resolve());
  });

  it.each([
    ['public', undefined, true],
    ['only_me', undefined, false],
    ['followers', 'public', false],
    [undefined, 'public', false],
    [undefined, undefined, true],
  ] as const)('after a yes to %s, a log for %s is still fine: %s', async (asked, now, isFine) => {
    phone.audiences = { ...(asked && { 'log-a': asked }) };
    const page = open();
    select();
    await act(async () => tap('Post selected (1)'));
    phone.audiences = { ...(now && { 'log-a': now }) };
    page.rerender(<Saved />);
    const [{ selected, isLogGood }] = phone.queue.mock.calls[0];
    expect(isLogGood(selected[0])).toBe(isFine);
  });

  it('has to be chosen again for a new log when the settings changed, and the others go on', async () => {
    const page = open();
    select(0, { uuid: null, audience: 'public' });
    select(1);
    expect(screen.getByText('New log · Everyone can watch')).toBeTruthy();
    phone.account = { ...OPEN, isPrivate: true, privacyRevision: 4 };
    page.rerender(<Saved />);
    expect(screen.getByText(/privacy settings changed. Review this video again/)).toBeTruthy();
    expect(screen.queryByText(/^New log/)).toBeNull();
    expect(await question(1)).toEqual(['Everyone can watch: Mountain b']);
    await act(async () => tap('Post selected (1)'));
    const [{ selected, isLogGood }] = phone.queue.mock.calls[0];
    expect(selected.map(({ attempt }) => attempt.id)).toEqual(['b']);
    expect(isLogGood(selected[0])).toBe(true);
  });

  it('waits for another log when that one is gone, also while the others are being posted', async () => {
    const page = open();
    select();
    await act(async () => tap('Post selected (1)'));
    const [{ selected, isLogGood, onSkipped }] = phone.queue.mock.calls[0];
    phone.gone = ['log-a'];
    page.rerender(<Saved />);
    expect(isLogGood(selected[0])).toBe(false);
    act(() => onSkipped('a', 'other'));
    expect(screen.getAllByText(/Its log or your privacy settings changed/)).toHaveLength(1);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    // It opens on the log that fits now, with the trim they made.
    tap('Review send for beta');
    const source = phone.editor.mock.lastCall?.[0].archive;
    expect(source?.batch).toMatchObject({ chosen: null, revisiting: true });
    expect(source?.edit.trim).toEqual({ startMs: 2000, endMs: 10000 });
  });
});

describe('the log of an approved video', () => {
  it('is still the one they chose when they open it again', () => {
    open();
    select(0, { uuid: 'another' });
    tap('Review send for beta');
    expect(phone.editor.mock.lastCall?.[0].archive?.batch).toMatchObject({ chosen: { uuid: 'another' } });
  });

  it('is approved again when the video was filed under another one meanwhile', () => {
    const page = open();
    select();
    page.rerender(<Saved clips={[clip('a', { tickUuid: 'log-a' })]} />);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    page.rerender(<Saved clips={[clip('a', { tickUuid: 'elsewhere' })]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
  });

  it('is of the climb that the video is on now: one that moved there and back is approved again', async () => {
    const [moved, back] = [clip('a', { climbUuid: 'b', climbName: 'Mountain b' }), clip('a')];
    phone.audiences = { 'log-a': 'public', 'log-b': 'only_me' };
    const page = open();
    page.rerender(<Saved clips={[back]} />);
    select();
    page.rerender(<Saved clips={[moved]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    select();
    expect(screen.getByText('Only you can watch')).toBeTruthy();
    page.rerender(<Saved clips={[back]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    expect(screen.queryByText('Only you can watch')).toBeNull();
    select();
    await act(async () => tap('Post selected (1)'));
    expect(phone.confirm.mock.lastCall?.[0].message).toMatch(/^Everyone can watch: Mountain a/);
    expect(phone.queue.mock.calls[0][0].selected.map(({ log }) => log.uuid)).toEqual(['log-a']);
  });

  it('gives way to that of another video on the same climb, also when the first one comes back', async () => {
    const other = clip('other', { climbUuid: 'a' });
    const page = open();
    select();
    page.rerender(<Saved clips={[clip('a', { climbUuid: 'b' }), other]} />);
    select(1);
    page.rerender(<Saved clips={[clip('a'), other]} />);
    await act(async () => tap('Post selected (1)'));
    expect(phone.queue.mock.calls[0][0].selected.map(({ attempt }) => attempt.id)).toEqual(['other']);
  });

  it('is not made twice, also while the server doesn’t have it, and says on its own card why it was refused', async () => {
    open();
    select(0, { uuid: null });
    phone.gone = ['new-a'];
    phone.queue.mockImplementationOnce(async ({ selected, onLogSaved, onSkipped }) => {
      onLogSaved('a', { ...(await selected[0].log.settle()), uuid: 'new-a' });
      onSkipped('a', { words: 'Your log didn’t save.' });
    });
    await act(async () => tap('Post selected (1)'));
    expect(screen.getByText('Your log didn’t save.')).toBeTruthy();
    await act(async () => tap('Post selected (1)'));
    const [{ selected }] = phone.queue.mock.calls[1];
    expect(selected[0].log).toMatchObject({ uuid: 'new-a', audience: 'public' });
    expect(await selected[0].log.settle()).toMatchObject({ uuid: 'new-a' });
  });

  it('keeps the receipt of a video that posting filed under a log at another angle', async () => {
    const page = open();
    select();
    phone.posts = [{ id: 'one', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected: [item], onQueued }) => {
      const on = await item.log.settle();
      const climb = { ...on.target.climb, angle: 55, isMirror: true };
      const posted = { ...on, target: { ...on.target, climb } };
      onQueued({ ...item, on: posted, postId: 'one', queueUri: 'kept' });
    });
    await act(async () => tap('Post selected (1)'));
    expect(screen.getByText('Mountain a · kilter · 55° · Mirrored')).toBeTruthy();
    page.rerender(<Saved clips={[clip('a', { postId: 'one', tickUuid: 'log-a', angle: 55, isMirror: true })]} />);
    expect(screen.getByText('Mountain a · kilter · 55° · Mirrored')).toBeTruthy();
    expect(screen.getByText('View post and sharing options')).toBeTruthy();
    expect(screen.queryByText('Review send for beta')).toBeNull();
  });
});
