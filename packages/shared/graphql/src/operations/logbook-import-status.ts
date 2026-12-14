import { gql } from 'graphql-request';
import type { LogbookImportStatus } from '@boardsesh/shared-schema/generated';

/** One row per board brand the climber linked, asked to import or imported into. */
export const GET_LOGBOOK_IMPORTS = gql`
  query GetLogbookImports {
    logbookImports {
      boardType
      state
      ticksAdded
      startedAt
      finishedAt
    }
  }
`;

export type LogbookImportRow = Pick<
  LogbookImportStatus,
  'boardType' | 'state' | 'ticksAdded' | 'startedAt' | 'finishedAt'
>;

export type GetLogbookImportsResponse = {
  logbookImports: LogbookImportRow[];
};
