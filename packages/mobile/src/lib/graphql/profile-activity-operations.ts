import { gql } from 'graphql-request';
import {
  GET_USER_GROUPED_ASCENTS_FEED,
  GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS,
  type LogbookGroupedAscentsFeedResponse,
  type ProfileSummaryInput,
} from '@boardsesh/graphql/operations';
import type { DeriveProfileViewModelInput, ProfileViewModel, RawGradeHighlight } from '@boardsesh/profile-stats';

// The 2.9 release line predates these server fields. Keep its generated
// schema and shared documents pinned and describe the new selections here.
export type ProfileChartsInput = ProfileSummaryInput & {
  charts: Pick<DeriveProfileViewModelInput, 'gradeFormat' | 'timeframe' | 'comparisonMode'>;
};

export type ProfileChartData = Pick<
  ProfileViewModel,
  | 'weeklyBars'
  | 'aggregatedStackedBars'
  | 'aggregatedFlashRedpointBars'
  | 'vPointsTimeline'
  | 'activityHeatmap'
  | 'periodComparison'
> & {
  activityCount: number;
  layoutNames: { key: string; label: string }[];
  hardestSend: Omit<RawGradeHighlight, 'status'> | null;
  hardestFlash: Omit<RawGradeHighlight, 'status'> | null;
};

export type GetProfileChartsQueryResponse = { profileSummary: { charts: ProfileChartData | null } };

export type GroupPage = { offset: number; groupItemOffset: number };
export type GroupedPageResponse = {
  userGroupedAscentsFeed: LogbookGroupedAscentsFeedResponse['userGroupedAscentsFeed'] & {
    nextGroupPage?: GroupPage | null;
  };
};

// Both pinned grouped documents select hasMore once. Preserve their item and
// session selections, including artwork negotiation.
export function groupedLogbookQuery(withSessions: boolean): string {
  const document = withSessions ? GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS : GET_USER_GROUPED_ASCENTS_FEED;
  return document.replace('hasMore', 'hasMore nextGroupPage { offset groupItemOffset }');
}

/** One aggregate read for every board. The response carries no logbook rows. */
export const GET_PROFILE_CHARTS = gql`
  fragment ProfileChartBars on ProfileChartBar {
    key
    label
    segments {
      key
      label
      value
    }
  }

  query GetProfileCharts($userId: ID!, $input: ProfileSummaryInput!) {
    profileSummary(userId: $userId, input: $input) {
      charts {
        activityCount
        layoutNames {
          key
          label
        }
        weeklyBars {
          ...ProfileChartBars
        }
        aggregatedStackedBars {
          bars {
            ...ProfileChartBars
          }
          legend {
            key
            label
          }
        }
        aggregatedFlashRedpointBars {
          key
          label
          values {
            key
            label
            value
          }
        }
        vPointsTimeline {
          weekLabels
          series {
            layoutKey
            displayName
            data
          }
          totalPoints
        }
        activityHeatmap {
          weeks
          startDate
          endDate
          maxCount
          days {
            date
            count
          }
        }
        hardestSend {
          label
          difficulty
        }
        hardestFlash {
          label
          difficulty
        }
        periodComparison {
          mode
          current {
            sends
            startDate
            endDate
          }
          previous {
            sends
            startDate
            endDate
          }
          sendsDelta
          sendsPercentChange
        }
      }
    }
  }
`;
