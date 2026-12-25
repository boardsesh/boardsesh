// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import {
  field,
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
vi.mock('../../privacy/ContentAudienceControl', () => ({ ContentAudienceControl: () => null }));
vi.mock('../../privacy/use-publication-audience', () => ({ usePublicationAudience: () => ({}) }));

import { comment } from '../../../dev/fixtures/comments';
import { CommentSheet } from '../CommentSheet';

const theirs = comment({ userId: 'story-robin', userDisplayName: 'Robin', body: 'Nice one' });
const own = comment({ userId: 'me', userDisplayName: 'Alex', body: 'Thanks' });

async function open(entityType: SocialEntityType) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommentSheet visible entityId="one" entityType={entityType} onClose={() => {}} />
    </QueryClientProvider>,
  );
  await settled();
}
const options = () =>
  screen
    .getAllByRole('group')
    .map((menu) => [...menu.querySelectorAll('button')].map((each) => each.textContent).join(', '));

beforeEach(() => {
  resetComments();
  server.comments = [theirs, own];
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

  it('leaves an empty place for one that was deleted', async () => {
    server.comments = [comment({ isDeleted: true, body: null })];
    await open('tick');
    expect([screen.queryByRole('group'), document.body.textContent?.includes('[deleted]')]).toEqual([null, true]);
  });
});
