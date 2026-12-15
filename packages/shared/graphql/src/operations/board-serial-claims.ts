import { gql } from 'graphql-request';

export const ADMIN_BOARD_SERIAL_CLAIMS = gql`
  query AdminBoardSerialClaims($offset: Int) {
    adminBoardSerialClaims(offset: $offset) {
      uuid
      createdAt
      claimantName
      gymUuid
      gymName
      boardUuid
      boardName
      boardSlug
      currentTarget
      serialNumber
      hasPhoto
    }
  }
`;

export const CLOSE_BOARD_SERIAL_CLAIM = gql`
  mutation CloseBoardSerialClaim($claimUuid: ID!) {
    closeBoardSerialClaim(claimUuid: $claimUuid)
  }
`;
