import { useMemo } from 'react';
import { useFollowedAuthorsSnapshot } from '../../../lib/graphql/hooks/use-followed-authors';

const NOBODY: ReadonlySet<string> = new Set();

/**
 * Who the viewer follows, for the "Following" mark. `known` is false until the
 * phone's snapshot has been read: with no answer nobody is marked, and nobody is
 * offered a Follow button they may not need.
 */
export function useFollowedUserIds(enabled: boolean): { userIds: ReadonlySet<string>; known: boolean } {
  const { data } = useFollowedAuthorsSnapshot({ loadWhenMissing: enabled });
  const users = enabled ? data?.users : undefined;
  return useMemo(
    () => ({ userIds: users ? new Set(users.map((author) => author.userId)) : NOBODY, known: users !== undefined }),
    [users],
  );
}
