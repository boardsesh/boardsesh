// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { bar, log, open, OPEN, phone, sent, tap, who } from './post-on-log-harness';

describe('who can watch', () => {
  it.each([
    ['public', 'Everyone can watch', 'Everyone can watch', 'sent, public'],
    ['followers', 'Followers', 'Only your followers can watch', 'sent, followers'],
    ['only_me', 'Only you', 'Only you can watch', 'sent, only_me'],
  ] as const)(
    'is who can see a log for %s: in the bar, on the page and after posting',
    async (audience, short, words, after) => {
      phone.logbook = [log('today', 2)];
      phone.audiences = { today: audience };
      await open(2);
      expect(bar()).toBe(`V3 · 40° · ${short}`);
      expect(who()?.startsWith(`${words} this on The Slab.`)).toBe(true);
      expect(who()?.includes('Same as your log.')).toBe(audience !== 'public');
      await tap('Post');
      expect(sent()).toBe(after);
      expect(phone.posts[0].isBoundToLog).toBe(audience !== 'public');
    },
  );

  it('is never said to be everyone before the log has answered', async () => {
    phone.logbook = [log('today', 2)];
    await open(2);
    expect(document.body.textContent).not.toContain('Everyone');
    expect(bar()).toBe('V3 · 40°');
    expect(who()).toMatch(/^Whoever can see your log can watch this/);
    await tap('Post');
    expect([sent(), phone.posts[0].isBoundToLog]).toEqual(['sent, unknown', true]);
  });

  it('changes on the log itself, with the app’s own picker', async () => {
    phone.logbook = [log('today', 2)];
    phone.audiences = { today: 'public' };
    await open(2);
    expect(screen.queryByText('who can see today')).toBeNull();
    await tap(/^Everyone can watch this/);
    expect(screen.getByText('who can see today')).toBeTruthy();
  });

  it('goes along with a new log in the same save, so that it never is open for a moment', async () => {
    await open(3);
    await tap(/^Everyone can watch this/);
    await tap('Only me');
    expect(bar()).toBe('V3 · 40° · Only you');
    await tap('Post');
    expect(phone.saves).toMatchObject([{ privacy: { audience: 'only_me', privacyRevision: 3 } }]);
    expect(phone.posts).toMatchObject([{ logUuid: 'new-2', isBoundToLog: true }]);
    // The server has not said yet, and this phone knows who it was saved for.
    expect(sent()).toBe('sent, only_me');
  });

  it('starts with followers on a private account', async () => {
    phone.account = { ...OPEN, isPrivate: true };
    await open(3);
    expect(who()).toMatch(/^Only your followers can watch this/);
    await tap('Post');
    expect(phone.saves).toMatchObject([{ privacy: { audience: 'followers' } }]);
    expect(phone.posts).toMatchObject([{ isBoundToLog: true }]);
  });

  it('claims nothing, and is tied to its log, when the account has not answered', async () => {
    phone.account = undefined;
    await open(3);
    expect(who()).toMatch(/^Whoever can see your log/);
    expect(screen.getByTestId('post-audience').tagName).not.toBe('BUTTON');
    await tap('Post');
    expect(phone.saves[0]).not.toHaveProperty('privacy');
    expect(phone.posts).toMatchObject([{ isBoundToLog: true }]);
  });
});
