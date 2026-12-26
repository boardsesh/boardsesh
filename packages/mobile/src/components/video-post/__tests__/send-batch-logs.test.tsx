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
    const [{ selected, isLogGood }] = phone.queue.mock.calls[0];
    phone.gone = ['log-a'];
    page.rerender(<Saved />);
    expect(isLogGood(selected[0])).toBe(false);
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
    phone.queue.mockImplementationOnce(async ({ selected: [item], onQueued }) =>
      onQueued({ ...item, on: await item.log.settle(), postId: 'one', queueUri: 'kept' }),
    );
    await act(async () => tap('Post selected (1)'));
    page.rerender(<Saved clips={[clip('a', { postId: 'one', tickUuid: 'log-a', angle: 55, isMirror: true })]} />);
    expect(screen.getByText('View post and sharing options')).toBeTruthy();
    expect(screen.queryByText('Review send for beta')).toBeNull();
  });
});
