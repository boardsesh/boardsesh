// @vitest-environment jsdom
// Opening a thread asks for its replies again, however recently they were read:
// the climber tapped a row that said how many there are.
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ViewProps = {
  comments: ReadonlyArray<{ uuid: string }>;
  loading: boolean;
  /** The comments on a log come with the replies under them. */
  thread?: { props: { thread: { rows: ReadonlyArray<{ key: string }>; status: string } } };
};
const view = vi.hoisted(() => ({ props: null as unknown as ViewProps }));
vi.mock('../CommentSheetView', () => ({
  CommentSheetView: (props: ViewProps) => {
    view.props = props;
    return null;
  },
}));
vi.mock('../CommentThread', () => ({ CommentThread: () => null }));
vi.mock('../../comments/ReplyingTo', () => ({ useReplyingTo: () => null, parentFor: () => '' }));
const request = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../lib/graphql/hooks/use-followed-authors', () => ({ useToggleAuthorFollow: () => ({}) }));
vi.mock('../../../lib/graphql/hooks', () => import('../../../lib/graphql/hooks/use-social'));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../comments/use-comment-actions', () => ({ useCommentActions: () => ({ act: () => {}, sheets: null }) }));
vi.mock('../../comments/use-count-comments', () => ({ useCountComments: () => () => () => {} }));
vi.mock('../../comments/CommentOptions', () => ({ CommentOptions: () => null }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../comments/use-write-comment', () => ({
  useWriteComment: () => ({ send: () => {}, isSending: false, trouble: null, clearTrouble: () => {}, sheet: null }),
}));
vi.mock('../../privacy/use-publication-audience', () => ({ usePublicationAudience: () => ({}) }));
vi.mock('../../privacy/PublicationAudiencePicker', () => ({ PublicationAudiencePicker: () => null }));
vi.mock('../../privacy/ContentAudienceControl', () => ({ ContentAudienceControl: () => null }));
vi.mock('../../PressableAvatar', () => ({ PressableAvatar: () => null }));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => 'now' }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));

import { CommentSheet } from '../CommentSheet';

const answer = (...uuids: string[]) => ({ comments: { comments: uuids.map((uuid) => ({ uuid })) } });
const shown = () =>
  view.props.thread?.props.thread.rows.map(({ key }) => key) ?? view.props.comments.map(({ uuid }) => uuid);
const isLoading = () => view.props.loading || view.props.thread?.props.thread.status === 'loading';
let client: QueryClient;

beforeEach(() => {
  request.mockReset();
  // The app's own default: an answer is good for five minutes.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('CommentSheet on a thread read before', () => {
  it.each(['tick', 'session'] as const)(
    'shows what it has and asks again, each time it opens: %s',
    async (entityType) => {
      const sheet = (entityId: string | null) => (
        <QueryClientProvider client={client}>
          <CommentSheet entityId={entityId} entityType={entityType} onClose={() => {}} />
        </QueryClientProvider>
      );
      request.mockResolvedValue(answer('first'));
      const { rerender } = render(sheet('log-1'));
      await waitFor(() => expect(shown()).toEqual(['first']));

      rerender(sheet(null));
      request.mockResolvedValue(answer('first', 'second'));
      rerender(sheet('log-1'));
      // No spinner over replies that are already here.
      expect(isLoading()).toBe(false);
      expect(shown()).toEqual(['first']);
      await waitFor(() => expect(shown()).toEqual(['first', 'second']));
      expect(request).toHaveBeenCalledTimes(2);
    },
  );
});
