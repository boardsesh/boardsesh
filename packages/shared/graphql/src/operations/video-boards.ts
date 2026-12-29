import { gql } from 'graphql-request';
import { BOARD_FIELDS_WITH_BOARD_ID } from './boards';

/** Video search can match the wall on an ascent, even on two kits of
 * the same layout. Keep the recorded GetMyBoards document unchanged. */
export const GET_VIDEO_BOARDS = gql`
  query GetVideoBoards($input: MyBoardsInput) {
    myBoards(input: $input) {
      boards {
        ${BOARD_FIELDS_WITH_BOARD_ID}
      }
      totalCount
      hasMore
    }
  }
`;
