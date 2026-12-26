import { logUuidRefusal } from '../climb-videos/server-refuses';
import { getHttpClient } from '../graphql/client';

/** For every answer with videos in it. A server from before videos had a log is asked again without that. */
export async function askForVideos<Answer>(document: string, variables: object): Promise<Answer> {
  if (!logUuidRefusal.isRefused()) {
    try {
      const answer = await getHttpClient().request<Answer>(document, variables);
      logUuidRefusal.forget();
      return answer;
    } catch (error) {
      if (!logUuidRefusal.learn(error)) {
        throw error;
      }
    }
  }
  return getHttpClient().request<Answer>(document.replace(/\blogUuid\b/, ''), variables);
}
