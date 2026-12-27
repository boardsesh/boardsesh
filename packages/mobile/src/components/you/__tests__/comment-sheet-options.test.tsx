// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import {
  breaks,
  field,
  held,
  press,
  refused,
  resetComments,
  server,
  settled,
  types,
} from '../../video-comments/__tests__/comments-harness';

// What the sheet for logs, sessions and playlists shares with the comments on a video: the ⋯ and what is said
// when a comment does not go up.
vi.mock('../../Sheet', () => ({
  Sheet: ({ children, footer }: { children?: ReactNode; footer?: ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));
vi.mock('../../AccessibleBottomSheetTextInput', async () => ({
  AccessibleBottomSheetTextInput: (await import('../../AccessibleTextInput')).AccessibleTextInput,
}));
vi.mock('../../privacy/PublicationAudiencePicker', () => ({ PublicationAudiencePicker: () => null }));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: ({ entityId }: { entityId: string }) => <i data-testid="audience">{entityId}</i>,
}));
const chosen = vi.hoisted(() => ({
  publication: undefined as { audience: string; privacyRevision: number } | undefined,
}));
vi.mock('../../privacy/use-publication-audience', () => ({ usePublicationAudience: () => ({ ...chosen }) }));

import { comment } from '../../../dev/fixtures/comments';
import { invalidateCredentialSnapshots } from '../../../lib/privacy/privacy-cache';
import { CommentSheet } from '../CommentSheet';

const theirs = comment({ userId: 'story-robin', userDisplayName: 'Robin', body: 'Nice one' });
const own = comment({ userId: 'me', userDisplayName: 'Alex', body: 'Thanks' });

async function open(entityType: SocialEntityType, isOwnLog?: boolean, canComment = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommentSheet
        visible
        entityId="one"
        entityType={entityType}
        isOwnLog={isOwnLog}
        canComment={canComment}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  await settled();
}
const options = () =>
  screen
    .getAllByRole('group')
    .map((menu) => [...menu.querySelectorAll('button')].map((each) => each.textContent).join(', '));

const asksAudienceOf = () => screen.queryAllByTestId('audience').map(({ textContent }) => textContent);

beforeEach(() => {
  resetComments();
  server.comments = [theirs, own];
  chosen.publication = undefined;
});
afterEach(cleanup);

describe.each<SocialEntityType>(['tick', 'session', 'playlist_climb'])('comments on a %s', (entityType) => {
  it('can be reported, their climber blocked, and their own deleted', async () => {
    server.answers = [true];
    await open(entityType);
    expect(options()).toEqual(['Report comment, Block Robin', 'Delete']);
    await press('Delete');
    expect(server.sent).toEqual([['delete', own.uuid]]);
  });

  it('ask who can see them only for their own', async () => {
    await open(entityType);
    expect(asksAudienceOf()).toEqual([own.uuid]);
  });

  it('leave nothing of what they were writing to whoever signs in next', async () => {
    server.write = refused('CLIMB_VIDEO_RULES');
    await open(entityType);
    await types('My words');
    await press('Post');
    expect([field().value, screen.queryAllByTestId('rules').length]).toEqual(['My words', 1]);
    act(invalidateCredentialSnapshots);
    await settled();
    // The rules are gone too: a yes would send the words of the one before.
    expect([field().value, screen.queryAllByTestId('rules').length]).toEqual(['', 0]);
  });
});

describe('a comment that went up for the wrong people, while its answer got lost', () => {
  const EVERYBODY = { audience: 'public', privacyRevision: 3 };
  const FOLLOWERS = { audience: 'followers', privacyRevision: 3 };
  const said = () => screen.queryByRole('alert')?.textContent ?? null;
  let made = 0;
  const upNow = () => `went-up-${made}`;
  /** Sent to everybody, and then nothing works for a moment. */
  const isUpForEverybody = async () => {
    chosen.publication = EVERYBODY;
    made += 1;
    const wentUp = comment({ uuid: upNow(), userId: 'me', body: 'My words', createdAt: new Date().toISOString() });
    await open('tick');
    server.read = breaks;
    server.write = async () => {
      server.comments = [wentUp, theirs, own];
      return breaks();
    };
    await types('My words');
    await press('Post');
    expect(field().value).toBe('My words');
    server.read = async () => true;
  };
  const chooseAndPost = async (publication: typeof EVERYBODY) => {
    chosen.publication = publication;
    // The sheet hears of it with the next thing that changes.
    await types(`${field().value} `);
    await press('Post');
  };

  it('goes to the ones they chose since, and isn’t sent again', async () => {
    await isUpForEverybody();
    await chooseAndPost(FOLLOWERS);
    expect([server.sent, server.written.length]).toEqual([[['audience', upNow(), FOLLOWERS]], 1]);
    expect([said(), field().value]).toEqual([null, '']);
  });

  it('says so when that fails, keeps the words, and tries again', async () => {
    await isUpForEverybody();
    server.setAudience = breaks;
    await chooseAndPost(FOLLOWERS);
    expect([said(), field().value.trim()]).toEqual([
      'Your comment is up, but who can see it didn’t change. Try again.',
      'My words',
    ]);
    server.setAudience = async () => true;
    await press('Post');
    expect([server.sent.length, server.written.length, said(), field().value]).toEqual([2, 1, null, '']);
    // It was found twice, and is still one comment.
    expect(server.logCounts).toEqual([['one', { addedReplies: 1 }]]);
  });

  it('is left alone when they didn’t choose again', async () => {
    await isUpForEverybody();
    await chooseAndPost(EVERYBODY);
    expect([server.sent, server.written.length, field().value]).toEqual([[], 1, '']);
  });

  it('is set right when it could be either of two tries', async () => {
    await isUpForEverybody();
    const wentUp = server.comments;
    // The first one is late, so it goes out once more, for the followers. That one gets lost too.
    server.comments = [theirs, own];
    server.write = async () => {
      server.read = breaks;
      server.comments = wentUp;
      return breaks();
    };
    await chooseAndPost(FOLLOWERS);
    server.read = async () => true;
    await chooseAndPost(EVERYBODY);
    expect([server.sent, server.written.length]).toEqual([[['audience', upNow(), EVERYBODY]], 2]);
  });
});

describe('the sheet for comments', () => {
  it('takes away what they report at once', async () => {
    await open('tick');
    await press('Report comment');
    await press('Something else');
    expect(server.sent).toEqual([['report', theirs.uuid, 'OTHER', null]]);
    expect(document.body.textContent).not.toContain('Nice one');
  });

  it('says why a comment was refused, and keeps the words', async () => {
    server.write = refused('COMMENT_WORDS_REFUSED');
    await open('session');
    await types('My words');
    await press('Post');
    expect(screen.getByRole('alert').textContent).toBe('This can’t be posted. Change the words and try again.');
    expect(field().value).toBe('My words');
  });

  it('keeps what they type while the last one is on its way', async () => {
    const { wait, end } = held();
    server.write = wait;
    await open('tick');
    await types('First');
    await press('Post');
    await types('First and more');
    await end();
    expect(field().value).toBe('and more');
  });

  it('counts a log’s comments down when one is reported, with the replies under it', async () => {
    server.comments = [{ ...theirs, replyCount: 2 }];
    await open('tick');
    await press('Report comment');
    await press('Spam');
    expect(server.logCounts).toEqual([['one', { addedReplies: -3 }]]);
  });

  it('keeps what people wrote out of recordings of the app', async () => {
    await open('tick');
    expect(screen.getByTestId('masked').textContent).toContain('Nice one');
  });

  it('leaves an empty place for one that was deleted', async () => {
    server.comments = [comment({ isDeleted: true, body: null, replyCount: 1 })];
    await open('tick');
    expect([screen.queryByRole('group'), document.body.textContent?.includes('This comment is gone.')]).toEqual([
      null,
      true,
    ]);
  });
});

describe('the comments on a log', () => {
  const ON_LOG = { entityType: 'tick', entityId: 'one' };
  const asked = comment({ userId: 'story-robin', userDisplayName: 'Robin', body: 'Left foot?', replyCount: 1 });
  const answer = comment({ userId: 'kim', userDisplayName: 'Kim', body: 'Yes', parentCommentUuid: asked.uuid });

  it('have replies under them, one level deep', async () => {
    server.comments = [asked];
    server.replies = [answer];
    await open('tick');
    expect(document.body.textContent).not.toContain('Yes');
    await press('Show 1 reply');
    await press('Reply, Kim');
    await types('Thanks');
    await press('Post');
    expect(server.written).toEqual([
      { ...ON_LOG, body: 'Thanks', parentCommentUuid: asked.uuid, canShowVideoRules: true },
    ]);
  });

  // The server refuses a comment on a log with a video over the rules only when it hears this.
  it('say that the rules can open, which those on a session do not', async () => {
    server.write = refused('CLIMB_VIDEO_RULES');
    await open('tick');
    await types('My words');
    await press('Post');
    expect(screen.queryAllByTestId('rules')).toHaveLength(1);
    cleanup();
    server.write = async () => true;
    await open('session');
    await types('Good night');
    await press('Post');
    expect(server.written).toEqual([
      { ...ON_LOG, body: 'My words', canShowVideoRules: true },
      { entityType: 'session', entityId: 'one', body: 'Good night' },
    ]);
  });

  it('asks who can see a reply only for their own as well', async () => {
    const mine = comment({ userId: 'me', body: 'Right foot', parentCommentUuid: asked.uuid });
    server.comments = [{ ...asked, replyCount: 2 }];
    server.replies = [answer, mine];
    await open('tick');
    await press('Show 2 replies');
    expect(asksAudienceOf()).toEqual([mine.uuid]);
  });

  it('are not answered by the next climber with the reply of the one before', async () => {
    server.comments = [asked];
    await open('tick');
    await press('Reply, Robin');
    expect(document.body.textContent).toContain('Replying to Robin');
    act(invalidateCredentialSnapshots);
    await settled();
    expect(document.body.textContent).not.toContain('Replying to Robin');
  });

  it('can be read signed out, without a Reply that leads nowhere', async () => {
    const answers = () => screen.queryAllByRole('button', { name: /^Reply/ }).length;
    await open('tick', false, false);
    expect([document.body.textContent?.includes('Nice one'), answers()]).toEqual([true, 0]);
    cleanup();
    await open('tick');
    expect(answers()).toBe(2);
  });

  it('say so in words about a log when they were stopped', async () => {
    server.write = refused('CLIMB_VIDEO_POSTING_STOPPED');
    await open('tick');
    await types('My words');
    await press('Post');
    expect([screen.getByRole('alert').textContent, field().value]).toEqual([
      'You can’t comment on this log right now.',
      'My words',
    ]);
  });

  it('can be removed from their own log, and from nobody else’s', async () => {
    server.answers = [true];
    server.take = async () => (server.comments = [own]);
    await open('tick', true);
    expect(options()).toEqual(['Remove from your log, Report comment, Block Robin', 'Delete']);
    await press('Remove from your log');
    expect([server.asked[0]?.message, server.sent]).toEqual([
      'It goes for everyone. Robin isn’t told.',
      [['remove', theirs.uuid]],
    ]);
    expect(document.body.textContent).not.toContain('Nice one');
    cleanup();
    server.comments = [theirs, own];
    await open('tick', false);
    expect(options()[0]).toBe('Report comment, Block Robin');
  });

  it('ask for the rules when the server does, and then go up without typing again', async () => {
    server.write = refused('CLIMB_VIDEO_RULES');
    await open('tick');
    await types('My words');
    await press('Post');
    expect([server.sent, field().value]).toEqual([[['rules', 'comment']], 'My words']);
    server.write = async () => true;
    act(() => server.agree?.());
    await settled();
    expect([server.written.length, field().value]).toEqual([2, '']);
  });
});

it.each<SocialEntityType>(['session', 'playlist_climb'])('has no replies on a %s, as before', async (entityType) => {
  await open(entityType);
  expect(screen.queryAllByRole('button', { name: /^Reply/ })).toEqual([]);
});
