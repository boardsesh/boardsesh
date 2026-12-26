import { GET_LOG_EXTRAS } from '@boardsesh/graphql/operations/log-extras';
import { getHttpClient } from '../graphql/client';
import { listening } from '../video-post/climb-video-requests';
import type { LogExtras } from './log-extras';
import { logExtrasRefusal } from './server-refuses';

/** The server refuses more at once. */
export const MAX_LOGS_ASKED = 100;

/** Null from a server that has no such thing yet, and it isn't asked again for a while. */
export async function askLogExtras(tickUuids: readonly string[]): Promise<readonly LogExtras[] | null> {
  if (logExtrasRefusal.isRefused()) {
    return null;
  }
  const hear = listening();
  try {
    const { logExtras } = await getHttpClient().request<{ logExtras: readonly LogExtras[] }>(GET_LOG_EXTRAS, {
      tickUuids,
    });
    hear(logExtras.flatMap(({ videos }) => videos));
    return logExtras;
  } catch (error) {
    if (logExtrasRefusal.learn(error)) {
      return null;
    }
    throw error;
  }
}
