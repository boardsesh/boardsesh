'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import MuiTypography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import CircularProgress from '@mui/material/CircularProgress';
import ChatBubbleOutlineOutlined from '@mui/icons-material/ChatBubbleOutlineOutlined';
import type { SocialEntityType, SortMode } from '@boardsesh/shared-schema';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { useInfiniteScroll } from '@/app/hooks/use-infinite-scroll';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import CommentItem from './comment-item';
import { PAGE_SIZE, useCommentPages } from './comment-reads';
import CommentRows from './comment-rows';

type CommentListProps = {
  entityType: SocialEntityType;
  entityId: string;
  refreshKey?: number;
  currentUserId?: string | null;
};

export default function CommentList({ entityType, entityId, refreshKey = 0, currentUserId }: CommentListProps) {
  const { t } = useTranslation('common');
  const [sortBy, setSortBy] = useState<SortMode>('new');
  const { token } = useWsAuthToken();
  const { showMessage } = useSnackbar();
  const {
    comments,
    totalCount,
    hasMore,
    shownOrder,
    isLoading,
    nextPage,
    rowsRef,
    read,
    loadMore,
    updateComment,
    removeComment,
  } = useCommentPages({ entityType, entityId, sortBy, token, pageSize: PAGE_SIZE });

  useEffect(() => {
    // When this fails, what is on the page stays. With nothing there, the empty state shows.
    read().catch(() => undefined);
  }, [read, refreshKey]);

  // The rows of the old order stay until the new one is here. When it can't be read, their button is pressed again.
  const isOldOrder = shownOrder !== null && shownOrder !== sortBy;
  useEffect(() => {
    if (isOldOrder && !isLoading) {
      setSortBy(shownOrder);
      showMessage(t('comment.loadFailed'), 'error');
    }
  }, [isOldOrder, isLoading, shownOrder, showMessage, t]);

  const handleLoadMore = useCallback(() => {
    loadMore().catch(() => showMessage(t('comment.errors.loadMore'), 'error'));
  }, [loadMore, showMessage, t]);

  const { sentinelRef } = useInfiniteScroll({ onLoadMore: handleLoadMore, hasMore });

  const handleSortChange = useCallback((_: React.MouseEvent<HTMLElement>, newSort: SortMode | null) => {
    if (newSort) {
      setSortBy(newSort);
    }
  }, []);

  // Only before the first comments are here. This runs again on every comment
  // anybody posts and on every new token, and taking the rows away for that would
  // take an open reply or edit with them.
  if (isLoading && comments.length === 0) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  return (
    <Box>
      {/* Sort controls */}
      {totalCount > 0 && (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1 }}>
            <MuiTypography variant="caption" color="text.secondary">
              {t('comment.count', { count: totalCount })}
            </MuiTypography>
            {isOldOrder && <CircularProgress size={16} />}
          </Box>
          <ToggleButtonGroup value={sortBy} exclusive onChange={handleSortChange} size="small">
            <ToggleButton value="new" sx={{ textTransform: 'none', px: 1, py: 0.25, fontSize: 12 }}>
              {t('comment.sort.new')}
            </ToggleButton>
            <ToggleButton value="top" sx={{ textTransform: 'none', px: 1, py: 0.25, fontSize: 12 }}>
              {t('comment.sort.top')}
            </ToggleButton>
            <ToggleButton value="controversial" sx={{ textTransform: 'none', px: 1, py: 0.25, fontSize: 12 }}>
              {t('comment.sort.controversial')}
            </ToggleButton>
            <ToggleButton value="hot" sx={{ textTransform: 'none', px: 1, py: 0.25, fontSize: 12 }}>
              {t('comment.sort.hot')}
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      )}

      {/* Comments */}
      {comments.length === 0 ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 4, gap: 1 }}>
          <ChatBubbleOutlineOutlined sx={{ fontSize: 32, color: 'var(--neutral-300)' }} />
          <MuiTypography variant="body2" color="text.secondary">
            {t('comment.empty')}
          </MuiTypography>
        </Box>
      ) : (
        <CommentRows
          hasMore={hasMore}
          nextPage={nextPage}
          rowsRef={rowsRef}
          onLoadMore={handleLoadMore}
          moreLabel={t('comment.showMoreComments')}
          markerRef={sentinelRef}
        >
          {comments.map((comment) => (
            <CommentItem
              key={comment.uuid}
              comment={comment}
              onCommentUpdated={updateComment}
              onCommentDeleted={removeComment}
              entityType={entityType}
              entityId={entityId}
              currentUserId={currentUserId}
              refreshKey={refreshKey}
            />
          ))}
        </CommentRows>
      )}
    </Box>
  );
}
