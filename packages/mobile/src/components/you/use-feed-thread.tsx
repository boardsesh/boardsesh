import { useCallback, useRef, useState } from 'react';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import type { BottomSheet } from '../sheet-presentation';
import { CommentSheet } from './CommentSheet';

/** `ownerUserId` is whose session it is. For a day without one, whose log has the comments. */
export type OpenFeedThread = (entityId: string, entityType: SocialEntityType, ownerUserId?: string | null) => void;

/** The comments behind a session card, for a feed of them. `climberId` when all of it is one climber's. */
export function useFeedThread(climberId?: string) {
  const sheetRef = useRef<BottomSheet | null>(null);
  const [thread, setThread] = useState<{ entityId: string; entityType: SocialEntityType; owner?: string | null }>();
  const { userId: viewerId } = useStoredUserId(true);
  const openThread = useCallback<OpenFeedThread>((entityId, entityType, owner) => {
    setThread({ entityId, entityType, owner });
    sheetRef.current?.snapToIndex(0);
  }, []);
  // On their own log they can take a comment off.
  const isOwnLog = thread?.entityType === 'tick' && viewerId !== undefined && (climberId ?? thread.owner) === viewerId;
  const threadSheet = (
    <CommentSheet
      sheetRef={sheetRef}
      entityId={thread?.entityId ?? null}
      entityType={thread?.entityType}
      isOwnLog={isOwnLog}
      onClose={() => setThread(undefined)}
    />
  );
  return { openThread, threadSheet };
}
