import { getHttpClient } from '../graphql/client';
import { rejectsSelection } from '../graphql/rejects-selection';

/** For every answer with videos in it. A server from before videos had a log is asked again without that. */
export async function askForVideos<Answer>(document: string, variables: object): Promise<Answer> {
  try {
    return await getHttpClient().request<Answer>(document, variables);
  } catch (error) {
    if (rejectsSelection(error, '"logUuid" on type "ClimbVideo"')) {
      return getHttpClient().request<Answer>(document.replace(/\blogUuid\b/, ''), variables);
    }
    throw error;
  }
}
