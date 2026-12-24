import { gql } from 'graphql-request';

export type { ClimbVideoAccess, ClimbVideoState, ClimbVideoUpload, PostClimbVideoInput } from '../generated/graphql';

// Beta videos posted to a climb (docs/operations/hosted-beta.md). An older backend
// has none of these fields, so an app that asks for them needs the new one live.

export const GET_CLIMB_VIDEO_ACCESS = gql`
  query ClimbVideoAccess {
    climbVideoAccess {
      canPost
      canWatch
    }
  }
`;

/** The same input again resumes the upload: fresh links, and the parts that are there. */
export const POST_CLIMB_VIDEO = gql`
  mutation PostClimbVideo($input: PostClimbVideoInput!) {
    postClimbVideo(input: $input) {
      id
      state
      partSize
      urls
      uploadedParts
    }
  }
`;

export const DELETE_CLIMB_VIDEO = gql`
  mutation DeleteClimbVideo($id: ID!) {
    deleteClimbVideo(id: $id)
  }
`;
