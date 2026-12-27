import { linksElsewhereRefusal, logUuidRefusal } from '../climb-videos/server-refuses';
import { getHttpClient } from '../graphql/client';

/** What the lists had to do without on an older server. */
const NEWER_FIELDS = [
  { field: /\blogUuid\b/, refusal: logUuidRefusal },
  { field: /\blinksElsewhere\b/, refusal: linksElsewhereRefusal },
];

/** For every answer with videos in it. A server from before one of these fields is asked again without it. */
export async function askForVideos<Answer>(document: string, variables: object): Promise<Answer> {
  const inDocument = NEWER_FIELDS.filter(({ field }) => field.test(document));
  const asked = inDocument.filter(({ refusal }) => !refusal.isRefused());
  const known = inDocument.reduce(
    (shorter, newer) => (asked.includes(newer) ? shorter : shorter.replace(newer.field, '')),
    document,
  );
  try {
    const answer = await getHttpClient().request<Answer>(known, variables);
    for (const { refusal } of asked) {
      refusal.forget();
    }
    return answer;
  } catch (error) {
    // Every field that it names, because one answer can refuse them all.
    const refused = asked.filter(({ refusal }) => refusal.learn(error));
    if (refused.length === 0) {
      throw error;
    }
    return askForVideos(document, variables);
  }
}
