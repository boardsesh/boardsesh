import {
  CREATE_INSTAGRAM_ARTWORK,
  type CreateInstagramArtworkMutation,
  type CreateInstagramArtworkMutationVariables,
  type InstagramArtworkInput,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../../lib/graphql/client';
import { validateShareImage } from '../../lib/temporary-share-image';

/** Asks the server to draw a card or a sticker. Resolves with a PNG as a data URL, for the account it was asked for. */
export async function renderInstagramArtwork(
  input: InstagramArtworkInput,
  generation: number,
  signal: AbortSignal,
): Promise<string> {
  const result = await getHttpClient().request<CreateInstagramArtworkMutation, CreateInstagramArtworkMutationVariables>(
    {
      document: CREATE_INSTAGRAM_ARTWORK,
      variables: { input },
      signal,
    },
  );
  const png = result.createInstagramArtwork;
  if (!png) {
    throw new Error('Artwork unavailable');
  }
  validateShareImage(png, generation);
  return png;
}
