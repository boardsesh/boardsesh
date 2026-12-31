import { linksElsewhereRefusal, logUuidRefusal, wallSizeRefusal } from '../climb-videos/server-refuses';
import { getHttpClient } from '../graphql/client';

const WALL_SIZE = { field: /\bwallSizes?\s*\{[^}]*\}/, refusal: wallSizeRefusal };
/** What the lists had to do without on an older server. */
const NEWER_FIELDS = [
  { field: /\blogUuid\b/, refusal: logUuidRefusal },
  { field: /\blinksElsewhere\b/, refusal: linksElsewhereRefusal },
  WALL_SIZE,
];

async function ask<Answer>(document: string, variables: object, newer: typeof NEWER_FIELDS): Promise<Answer> {
  const inDocument = newer.filter(({ field }) => field.test(document));
  const asked = inDocument.filter(({ refusal }) => !refusal.isRefused());
  const known = inDocument.reduce(
    (shorter, each) => (asked.includes(each) ? shorter : shorter.replace(each.field, '')),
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
    return ask(document, variables, newer);
  }
}

/** For every answer with videos in it. A server from before one of these fields is asked again without it. */
export const askForVideos = <Answer>(document: string, variables: object) =>
  ask<Answer>(document, variables, NEWER_FIELDS);

/** The same for whoever decides by itself what an older server means that knows no logs. */
export const askWithoutWallSize = <Answer>(document: string, variables: object) =>
  ask<Answer>(document, variables, [WALL_SIZE]);
