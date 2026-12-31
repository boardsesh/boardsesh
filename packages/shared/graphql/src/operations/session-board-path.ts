// Keep the whole-path operation compatible with existing servers. A new
// argument, even with an omitted variable, fails validation on those servers.
export const SET_SESSION_BOARD_PATH = `
  mutation SetSessionBoardPath($boardPath: String!) {
    setSessionBoardPath(boardPath: $boardPath) {
      id
      boardPath
    }
  }
`;

// A projected path can hide the room's actual wall. A tilt must never fall
// back to a whole-path update when an older server rejects the argument.
export const SET_SESSION_BOARD_ANGLE = `
  mutation SetSessionBoardAngle($boardPath: String!) {
    setSessionBoardPath(boardPath: $boardPath, angleOnly: true) {
      id
      boardPath
    }
  }
`;
