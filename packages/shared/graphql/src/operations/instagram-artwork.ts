import { gql } from 'graphql-request';

export type {
  CreateInstagramArtworkMutation,
  CreateInstagramArtworkMutationVariables,
  InstagramArtworkInput,
  InstagramArtworkStyle,
} from '../generated/graphql';

export const CREATE_INSTAGRAM_ARTWORK = gql`
  mutation CreateInstagramArtwork($input: InstagramArtworkInput!) {
    createInstagramArtwork(input: $input)
  }
`;
