import { gql } from 'graphql-request';
import type { GetProfileBenchmarksQuery, GetProfileBenchmarksQueryVariables } from '../generated/graphql';

export type { ProfileBenchmarkSetupInput, ProfileBenchmarksInput } from '../generated/graphql';

/**
 * Benchmark completion on the Profile (epic #8682): the climber's setups with a
 * benchmark send, and for one of them every grade's done and total. Cumulative,
 * whatever period the Profile shows; `month` / `year` only fill `period` and
 * each setup's `firstSendsInPeriod` / `completedGradesInPeriod`, the recap's
 * "first sent" numbers. Readable without signing in; the server applies the
 * `userTicks` privacy rules. docs/data/benchmark-completion.md.
 */
export const GET_PROFILE_BENCHMARKS = gql`
  fragment ProfileBenchmarkSetupFields on ProfileBenchmarkSetup {
    boardType
    layoutId
    angle
    benchmarkTerm
    sizeId
    setIds
    done
    total
    firstSendsInPeriod
    completedGradesInPeriod
  }

  fragment ProfileBenchmarkGradeFields on ProfileBenchmarkGrade {
    difficulty
    done
    total
    completedOn
  }

  query GetProfileBenchmarks($userId: ID!, $input: ProfileBenchmarksInput!) {
    profileBenchmarks(userId: $userId, input: $input) {
      setup {
        ...ProfileBenchmarkSetupFields
      }
      setups {
        ...ProfileBenchmarkSetupFields
      }
      grades {
        ...ProfileBenchmarkGradeFields
      }
      overall {
        done
        total
      }
      closest {
        ...ProfileBenchmarkGradeFields
      }
      period {
        month
        year
        firstSends
        examples {
          boardType
          layoutId
          climbUuid
          climbName
          angle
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
        completedGrades
      }
      timeZone
    }
  }
`;

export type GetProfileBenchmarksQueryResponse = GetProfileBenchmarksQuery;
export type GetProfileBenchmarksVariables = GetProfileBenchmarksQueryVariables;
export type ProfileBenchmarksData = GetProfileBenchmarksQuery['profileBenchmarks'];
