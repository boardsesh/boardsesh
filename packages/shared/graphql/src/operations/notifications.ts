import { gql } from 'graphql-request';
import type {
  Notification,
  NotificationConnection,
  NotificationType,
  GroupedNotificationConnection,
  FollowConnection,
  SocialEntityType,
  Comment,
} from '@boardsesh/shared-schema';
import { CLIMB_VIDEO_NOTICE_FIELDS } from './climb-video-reports';
import { DIRECTORY_NOTICE_FIELDS } from './directory-reports';

// ============================================
// Notification Queries
// ============================================

export const GET_NOTIFICATIONS = gql`
  query GetNotifications($unreadOnly: Boolean, $limit: Int, $offset: Int) {
    notifications(unreadOnly: $unreadOnly, limit: $limit, offset: $offset) {
      notifications {
        uuid
        type
        actorId
        actorDisplayName
        actorAvatarUrl
        entityType
        entityId
        commentBody
        climbName
        climbUuid
        boardType
        proposalUuid
        proposalType
        proposalValue
        sprayWallName
        sprayWallUuid
        sprayVersionId
        sprayResetOfWallUuid
        isRead
        createdAt
      }
      totalCount
      unreadCount
      hasMore
    }
  }
`;

export const GET_GROUPED_NOTIFICATIONS = gql`
  query GetGroupedNotifications($limit: Int, $offset: Int) {
    groupedNotifications(limit: $limit, offset: $offset) {
      groups {
        uuid
        type
        entityType
        entityId
        actorCount
        actors {
          id
          displayName
          avatarUrl
        }
        commentBody
        climbName
        climbUuid
        boardType
        climbLayoutId
        climbAngle
        climbFrames
        climbCompatibleSizeIds
        climbCharacteristics
        threadEntityType
        threadEntityId
        proposalUuid
        proposalType
        proposalValue
        setterUsername
        gymName
        sprayWallName
        sprayWallUuid
        sprayVersionId
        sprayResetOfWallUuid
        ${DIRECTORY_NOTICE_FIELDS}
        ${CLIMB_VIDEO_NOTICE_FIELDS}
        commentUuid
        parentCommentUuid
        isRead
        createdAt
      }
      totalCount
      unreadCount
      hasMore
    }
  }
`;

export const GET_UNREAD_NOTIFICATION_COUNT = gql`
  query GetUnreadNotificationCount {
    unreadNotificationCount
  }
`;

/**
 * Everyone behind one grouped notification — the follow-back list for
 * "Sarah and 4 others started following you", which a group's 3-actor cap
 * can't show. Same selection set as GET_FOLLOWERS so both feed one row
 * component.
 */
export const GET_NOTIFICATION_ACTORS = gql`
  query GetNotificationActors($input: NotificationActorsInput!) {
    notificationActors(input: $input) {
      users {
        id
        displayName
        avatarUrl
        followerCount
        followingCount
        isFollowedByMe
      }
      totalCount
      hasMore
    }
  }
`;

// ============================================
// Notification Mutations
// ============================================

export const MARK_NOTIFICATION_READ = gql`
  mutation MarkNotificationRead($notificationUuid: ID!) {
    markNotificationRead(notificationUuid: $notificationUuid)
  }
`;

export const MARK_GROUP_NOTIFICATIONS_READ = gql`
  mutation MarkGroupNotificationsRead($type: NotificationType!, $entityType: SocialEntityType, $entityId: String) {
    markGroupNotificationsRead(type: $type, entityType: $entityType, entityId: $entityId)
  }
`;

export const MARK_ALL_NOTIFICATIONS_READ = gql`
  mutation MarkAllNotificationsRead {
    markAllNotificationsRead
  }
`;

// ============================================
// Notification Subscription
// ============================================

export const NOTIFICATION_RECEIVED_SUBSCRIPTION = `
  subscription NotificationReceived {
    notificationReceived {
      notification {
        uuid
        type
        actorId
        actorDisplayName
        actorAvatarUrl
        entityType
        entityId
        commentBody
        climbName
        climbUuid
        boardType
        proposalUuid
        proposalType
        proposalValue
        gymName
        sprayWallName
        sprayWallUuid
        sprayVersionId
        sprayResetOfWallUuid
        isRead
        createdAt
      }
    }
  }
`;

// ============================================
// Comment Updates Subscription
// ============================================

export const COMMENT_UPDATES_SUBSCRIPTION = `
  subscription CommentUpdates($entityType: SocialEntityType!, $entityId: String!) {
    commentUpdates(entityType: $entityType, entityId: $entityId) {
      __typename
      ... on CommentAdded {
        comment {
          uuid
          userId
          userDisplayName
          userAvatarUrl
          entityType
          entityId
          parentCommentUuid
          body
          isDeleted
          replyCount
          upvotes
          downvotes
          voteScore
          userVote
          createdAt
          updatedAt
        }
      }
      ... on CommentUpdated {
        comment {
          uuid
          userId
          userDisplayName
          userAvatarUrl
          entityType
          entityId
          parentCommentUuid
          body
          isDeleted
          replyCount
          upvotes
          downvotes
          voteScore
          userVote
          createdAt
          updatedAt
        }
      }
      ... on CommentDeleted {
        commentUuid
        entityType
        entityId
      }
    }
  }
`;

// ============================================
// Query/Mutation Variable Types
// ============================================

export type GetNotificationsQueryVariables = {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
};

export type GetNotificationsQueryResponse = {
  notifications: NotificationConnection;
};

export type GetGroupedNotificationsQueryVariables = {
  limit?: number;
  offset?: number;
};

export type GetGroupedNotificationsQueryResponse = {
  groupedNotifications: GroupedNotificationConnection;
};

export type GetUnreadNotificationCountQueryResponse = {
  unreadNotificationCount: number;
};

export type GetNotificationActorsQueryVariables = {
  input: {
    type: NotificationType;
    entityType?: SocialEntityType | null;
    entityId?: string | null;
    limit?: number;
    offset?: number;
  };
};

export type GetNotificationActorsQueryResponse = {
  notificationActors: FollowConnection;
};

export type MarkNotificationReadMutationVariables = {
  notificationUuid: string;
};

export type MarkNotificationReadMutationResponse = {
  markNotificationRead: boolean;
};

export type MarkGroupNotificationsReadMutationVariables = {
  type: string;
  entityType?: string | null;
  entityId?: string | null;
};

export type MarkGroupNotificationsReadMutationResponse = {
  markGroupNotificationsRead: number;
};

export type MarkAllNotificationsReadMutationResponse = {
  markAllNotificationsRead: boolean;
};

export type NotificationReceivedSubscriptionResponse = {
  notificationReceived: {
    notification: Notification;
  };
};

export type CommentUpdatesSubscriptionVariables = {
  entityType: SocialEntityType;
  entityId: string;
};

export type CommentUpdatesSubscriptionResponse = {
  commentUpdates:
    | { __typename: 'CommentAdded'; comment: Comment }
    | { __typename: 'CommentUpdated'; comment: Comment }
    | {
        __typename: 'CommentDeleted';
        commentUuid: string;
        entityType: SocialEntityType;
        entityId: string;
      };
};

/** A push opens one pending request even when its inbox group has several actors. */
export const REQUEST_NOTIFICATION = gql`
  query RequestNotification($notificationUuid: ID!) {
    requestNotification(notificationUuid: $notificationUuid) {
      uuid
      type
      entityType
      entityId
      actorCount
      actors {
        id
        displayName
        avatarUrl
      }
      boardType
      isRead
      createdAt
    }
  }
`;
