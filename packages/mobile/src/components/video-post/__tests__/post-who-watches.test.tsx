// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { change, isSent, log, open, OPEN, phone, row, tap, tapPost } from './post-on-log-harness';

describe('public beta with a separate log audience', () => {
  it.each([
    ['public', 'Everyone can watch'],
    ['followers', 'Only your followers see the log'],
    ['only_me', 'Only you see the log'],
  ] as const)('shows the audience of a %s log separately from the public video', async (audience, words) => {
    phone.logbook = [log('today', 2)];
    phone.audiences = { today: audience };
    await open(2);
    expect(document.body.textContent).toContain(
      'On a public climb, anyone can watch your beta video and see your name, even if your account is private.',
    );
    expect(row()).toMatch(new RegExp(`^Sent in 4 · Today · ${words}$`));
    await tapPost();
    expect([isSent(), phone.posts[0].isBoundToLog]).toEqual([true, audience !== 'public']);
  });

  it('is never said to be everyone before the log has answered', async () => {
    phone.logbook = [log('today', 2)];
    await open(2);
    expect(document.body.textContent).not.toContain('Everyone');
    expect(row()).toContain(' · Check who sees the log');
    await tapPost();
    expect(phone.posts[0].isBoundToLog).toBe(true);
  });

  it('changes on the log itself, with the app’s own picker', async () => {
    phone.logbook = [log('today', 2)];
    phone.audiences = { today: 'public' };
    await open(2);
    expect(screen.queryByText('who can see today')).toBeNull();
    await change();
    expect(screen.getByText('who can see today')).toBeTruthy();
  });

  it('goes along with a new log in the same save, so that it never is open for a moment', async () => {
    await open(3);
    await change();
    await tap('Only me');
    expect(row()).toMatch(/^New log · Today · 40° · Only you see the log/);
    await tapPost();
    expect(phone.saves).toMatchObject([{ privacy: { audience: 'only_me', privacyRevision: 3 } }]);
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2', isBoundToLog: true }]);
  });

  it('starts with followers on a private account', async () => {
    phone.account = { ...OPEN, isPrivate: true };
    await open(3);
    expect(row()).toMatch(/^New log · Today · Only your followers see the log/);
    await tapPost();
    expect(phone.saves).toMatchObject([{ privacy: { audience: 'followers' } }]);
    expect(phone.posts).toMatchObject([{ isBoundToLog: true }]);
  });

  it('claims nothing, and is tied to its log, when the account has not answered', async () => {
    phone.account = undefined;
    await open(3);
    expect(row()).toMatch(/^New log · Today · Check who sees the log/);
    // There is no other log and nobody to choose, so there is nothing to open.
    expect(screen.getByTestId('details-watchers').tagName).not.toBe('BUTTON');
    await tapPost();
    expect(phone.saves[0]).not.toHaveProperty('privacy');
    expect(phone.posts).toMatchObject([{ isBoundToLog: true }]);
  });
});
