'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import MuiTypography from '@mui/material/Typography';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { useSession } from 'next-auth/react';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { socketCredentialHandle } from '@/app/lib/auth/browser-access-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { getBackendWsUrl } from '@/app/lib/backend-url';
import { acquireRealtimeClient, subscribe } from '@/app/lib/realtime/graphql-client';
import {
  ADD_COMMENT,
  type AddCommentMutationVariables,
  type AddCommentMutationResponse,
  COMMENT_UPDATES_SUBSCRIPTION,
  type CommentUpdatesSubscriptionResponse,
  type CommentUpdatesSubscriptionVariables,
} from '@boardsesh/graphql/operations';
import CommentForm from './comment-form';
import CommentList from './comment-list';
import { useCommentTrouble } from './use-comment-trouble';

type CommentSectionProps = {
  entityType: SocialEntityType;
  entityId: string;
  title?: string;
  headingComponent?: 'h2' | 'h3';
};

export default function CommentSection({ entityType, entityId, title, headingComponent = 'h2' }: CommentSectionProps) {
  const { t } = useTranslation('common');
  const [refreshKey, setRefreshKey] = useState(0);
  const { data: session } = useSession();
  const { token, isAuthenticated } = useWsAuthToken();
  // The same while the viewer is, so a token refresh keeps the live socket (#7596 B3b).
  const socketToken = socketCredentialHandle(token);
  const currentUserId = session?.user?.id ?? null;
  const sayTrouble = useCommentTrouble();
  const resolvedTitle = title ?? t('comment.discussionTitle');

  // Live comment updates, for the readers who can actually take part.
  //
  // Anonymous visitors get the thread over HTTP — `CommentList` fetches it on
  // mount and on every `refreshKey` bump — and the composer below is already
  // gated on `isAuthenticated`, so all a signed-out reader loses is live push.
  // Opening the socket for them meant every crawler and every drive-by reader
  // of a climb page held a backend connection: the last eager socket on the
  // board front doors (#4433).
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    const wsUrl = getBackendWsUrl();
    if (!wsUrl) {
      return;
    }

    // The tab's shared socket: the privacy bridge is already subscribed on it.
    const { client: wsClient, release } = acquireRealtimeClient({ url: wsUrl, authToken: socketToken });

    const unsub = subscribe<CommentUpdatesSubscriptionResponse, CommentUpdatesSubscriptionVariables>(
      wsClient,
      {
        query: COMMENT_UPDATES_SUBSCRIPTION,
        variables: { entityType, entityId },
      },
      {
        next: (data) => {
          if (data?.commentUpdates) {
            // Any comment change triggers a refresh
            setRefreshKey((prev) => prev + 1);
          }
        },
        error: (err) => {
          console.error('[CommentSection] Subscription error:', err);
        },
        complete: () => {
          // Subscription ended
        },
      },
    );

    return () => {
      unsub();
      release();
    };
  }, [entityType, entityId, socketToken, isAuthenticated]);

  const handleAddComment = useCallback(
    async (body: string) => {
      if (!token) {
        sayTrouble(null, t('comment.errors.post'));
        return false;
      }
      try {
        const client = createGraphQLHttpClient(token);
        await client.request<AddCommentMutationResponse, AddCommentMutationVariables>(ADD_COMMENT, {
          input: { entityType, entityId, body },
        });
        setRefreshKey((prev) => prev + 1);
        return true;
      } catch (error) {
        sayTrouble(error, t('comment.errors.post'));
        return false;
      }
    },
    [token, entityType, entityId, sayTrouble, t],
  );

  return (
    <Box>
      <MuiTypography variant="h6" component={headingComponent} sx={{ mb: 2 }}>
        {resolvedTitle}
      </MuiTypography>

      {isAuthenticated ? (
        <Box sx={{ mb: 2 }}>
          <CommentForm onSubmit={handleAddComment} placeholder={t('comment.thoughtsPlaceholder')} />
        </Box>
      ) : (
        <MuiTypography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('comment.signInPrompt')}
        </MuiTypography>
      )}

      {/* Keyed: the list keeps its comments while it reads again, so another thread needs a list of its own. */}
      <CommentList
        key={`${entityType}:${entityId}`}
        entityType={entityType}
        entityId={entityId}
        refreshKey={refreshKey}
        currentUserId={currentUserId}
      />
    </Box>
  );
}
