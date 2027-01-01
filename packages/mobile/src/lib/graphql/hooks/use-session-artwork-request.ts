import { useHighlightShare } from '../../../hooks/use-highlight-share';
import { getHttpClient } from '../client';

// Only the website accepts signed-out profile routes. Strip its prompt field
// from the shared grouped document before sending an app request.
const websitePrompt = /^[ \t]*requiresSignIn\n/m;
const artworkField = /^[ \t]*(?:artworkScope|viewerCanShareArtwork)\n/m;
const continuation = /\s*nextGroupPage\s*\{\s*offset\s+groupItemOffset\s*\}/;

/** A backend rollback must not take down Logbook or session detail. */
export function useSessionArtworkRequest() {
  const canPreview = !!useHighlightShare();
  return async function request<T>(
    document: string,
    variables: Record<string, unknown>,
    legacy = document.replace(artworkField, ''),
  ): Promise<T> {
    const input = variables.input as { groupItemOffset?: number } | undefined;
    const requestVariables = { ...variables };
    if (input?.groupItemOffset === 0) {
      // Legacy AscentFeedInput rejects even an explicit start-of-group offset.
      const wholeGroup = { ...input };
      delete wholeGroup.groupItemOffset;
      requestVariables.input = wholeGroup;
    }
    const send = (query: string) => getHttpClient().request<T>(query.replace(websitePrompt, ''), requestVariables);
    try {
      return await send(canPreview ? document : legacy);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      if (/Cannot query field "nextGroupPage"/.test(error.message) && continuation.test(legacy)) {
        // A partial group cannot resume on a server that only pages by
        // whole groups. Never silently duplicate or skip the rest of one.
        if (!input?.groupItemOffset) {
          return send(legacy.replace(continuation, ''));
        }
      }
      if (canPreview && /Cannot query field "(?:artworkScope|viewerCanShareArtwork)"/.test(error.message)) {
        return send(legacy);
      }
      throw error;
    }
  };
}
