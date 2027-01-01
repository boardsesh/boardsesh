import { gql } from 'graphql-request';
import type {
  CreateProfileRecapShareLinkMutation,
  CreateProfileRecapShareLinkMutationVariables,
  GetProfileChartsQuery,
  GetProfileSummaryQuery,
  GetProfileSummaryQueryVariables,
} from '../generated/graphql';

export type {
  ProfileRecapKind,
  ProfileSummaryInput,
  ProfileSummaryPeriod,
  ProfileYearRecapStatus,
} from '../generated/graphql';

/**
 * The Profile tab summary for one scope (epic #8682): hero sentence, totals,
 * board and angle counts, grade pyramid, top sends with their board art, month
 * series, the 12-week series with its consistency score, the monthly recap and,
 * for a year, the yearly recap, all from `buildProfileSummary` on the server.
 * Readable without signing in; the server applies the `userTicks` privacy rules.
 */
export const GET_PROFILE_SUMMARY = gql`
  fragment ProfileGradeRefFields on ProfileGradeRef {
    difficulty
    boardType
  }

  fragment ProfileSummaryTotalsFields on ProfileSummaryTotals {
    ticks
    sends
    flashes
    sessions
    climbingDays
    hardest {
      ...ProfileGradeRefFields
    }
    hasImportedTicks
  }

  fragment ProfileGradePyramidRowFields on ProfileGradePyramidRow {
    difficulty
    boardType
    sends
    flashes
  }

  fragment ProfileTopSendFields on ProfileTopSend {
    boardType
    layoutId
    climbUuid
    climbName
    angle
    isMirror
    difficulty
    status
    climbedAt
    date
    frames
    renderBoard {
      layoutId
      sizeId
      setIds
    }
  }

  query GetProfileSummary($userId: ID!, $input: ProfileSummaryInput!) {
    profileSummary(userId: $userId, input: $input) {
      scope {
        period
        month
        year
        requestedPeriod
        requestedMonth
        requestedYear
        fellBackToAllTime
        boardType
        layoutId
        availableMonths
        availableYears
        timeZone
      }
      hero {
        key
        params {
          sends
          sessions
          climbingDays
          month
          year
          hardest {
            ...ProfileGradeRefFields
          }
        }
      }
      totals {
        ...ProfileSummaryTotalsFields
      }
      boards {
        boardType
        layoutId
        sends
        ticks
      }
      angles {
        angle
        sends
        ticks
      }
      gradePyramid {
        ...ProfileGradePyramidRowFields
      }
      topSends {
        ...ProfileTopSendFields
      }
      monthSeries {
        month
        sends
        flashes
        ticks
        hardest {
          ...ProfileGradeRefFields
        }
        climbingDays
      }
      weekSeries {
        weekStart
        sends
        ticks
        sessions
        climbingDays
      }
      consistency {
        activeWeeks
        totalWeeks
      }
      focusMonth
      recap {
        month
        kind
        totals {
          ...ProfileSummaryTotalsFields
        }
        grades {
          ...ProfileGradePyramidRowFields
        }
        topSend {
          ...ProfileTopSendFields
        }
        sessions {
          key
          date
          startedAt
          ticks
          tiles {
            difficulty
            status
            boardType
          }
        }
      }
      yearRecap {
        year
        status
        sends
        recap {
          year
          totals {
            ...ProfileSummaryTotalsFields
          }
          months {
            month
            sends
            climbingDays
          }
          climbedDates
          busiestDay {
            date
            sends
          }
          boards {
            boardType
            sends
          }
          topBoard {
            boardType
            layoutId
            sends
            climbingDays
            angle
            everySendAtAngle
            others {
              boardType
              layoutId
              sends
            }
          }
          topSends {
            ...ProfileTopSendFields
          }
          grades {
            ...ProfileGradePyramidRowFields
          }
        }
      }
    }
  }
`;

export type GetProfileSummaryQueryResponse = GetProfileSummaryQuery;
export type GetProfileSummaryVariables = GetProfileSummaryQueryVariables;
export type ProfileSummaryData = GetProfileSummaryQuery['profileSummary'];

/**
 * A 24-hour link to the signed-in climber's own recap share image
 * (`/og/profile-recap`) for one month or one year, which opens even when the
 * profile is private. Mint it when the climber taps Share; never store it.
 */
export const CREATE_PROFILE_RECAP_SHARE_LINK = gql`
  mutation CreateProfileRecapShareLink($input: ProfileRecapShareLinkInput!) {
    createProfileRecapShareLink(input: $input) {
      url
      expiresAt
    }
  }
`;

export type CreateProfileRecapShareLinkMutationResponse = CreateProfileRecapShareLinkMutation;
export type CreateProfileRecapShareLinkVariables = CreateProfileRecapShareLinkMutationVariables;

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
        overviewBars {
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

export type GetProfileChartsQueryResponse = GetProfileChartsQuery;
export type ProfileChartData = NonNullable<GetProfileChartsQuery['profileSummary']['charts']>;
