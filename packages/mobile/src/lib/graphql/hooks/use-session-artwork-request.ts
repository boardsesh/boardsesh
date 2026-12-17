import { useHighlightShare } from '../../../hooks/use-highlight-share';
import { getHttpClient } from '../client';

// Older builds and recorded fixtures predate artwork. Only add it for capable clients.
const artworkField = /^[ \t]*(?:artworkScope|viewerCanShareArtwork)\n/m;

/** A backend rollback must not take down Logbook or session detail along with artwork. */
export function useSessionArtworkRequest() {
  const canPreview = !!useHighlightShare();
  return async function request<T>(
    document: string,
    variables: Record<string, unknown>,
    legacy = document.replace(artworkField, ''),
  ): Promise<T> {
    const send = (query: string) => getHttpClient().request<T>(query, variables);
    if (!canPreview) {
      return send(legacy);
    }
    try {
      return await send(document);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/Cannot query field "(?:artworkScope|viewerCanShareArtwork)"/.test(error.message)
      ) {
        throw error;
      }
      return send(legacy);
    }
  };
}
