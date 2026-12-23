import { gql } from 'graphql-request';

export type HostedBetaTarget = {
  boardName: string;
  climbUuid: string;
  angle: number;
  isMirror: boolean;
};

export type HostedBetaVideo = {
  id: string;
  status: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED';
  createdAt: string;
  angle: number;
  isMirror: boolean;
  bytes: number;
};

export type HostedBetaUpload = {
  id: string;
  partSize: number;
  urls: string[];
};

export const HOSTED_BETA_ENABLED = gql`
  query HostedBetaEnabled {
    hostedBetaEnabled
  }
`;

export const HOSTED_BETA_VIDEOS = gql`
  query HostedBetaVideos($boardName: String!, $climbUuid: String!) {
    hostedBetaVideos(boardName: $boardName, climbUuid: $climbUuid) {
      id
      status
      createdAt
      angle
      isMirror
      bytes
    }
  }
`;

export const MY_HOSTED_BETA_VIDEOS = gql`
  query MyHostedBetaVideos {
    myHostedBetaVideos {
      id
      status
      createdAt
      angle
      isMirror
      bytes
    }
  }
`;

export const HOSTED_BETA_PLAYBACK = gql`
  query HostedBetaPlayback($id: ID!) {
    hostedBetaPlayback(id: $id) {
      url
    }
  }
`;

export const BEGIN_HOSTED_BETA_UPLOAD = gql`
  mutation BeginHostedBetaUpload($input: BeginHostedBetaUploadInput!) {
    beginHostedBetaUpload(input: $input) {
      id
      partSize
      urls
    }
  }
`;

export const RESUME_HOSTED_BETA_UPLOAD = gql`
  mutation ResumeHostedBetaUpload($id: ID!) {
    resumeHostedBetaUpload(id: $id) {
      id
      partSize
      urls
    }
  }
`;

export const FINISH_HOSTED_BETA_UPLOAD = gql`
  mutation FinishHostedBetaUpload($id: ID!, $etags: [String!]!) {
    finishHostedBetaUpload(id: $id, etags: $etags)
  }
`;

export const DELETE_HOSTED_BETA_VIDEO = gql`
  mutation DeleteHostedBetaVideo($id: ID!) {
    deleteHostedBetaVideo(id: $id)
  }
`;
