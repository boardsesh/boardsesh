import { useCallback, useSyncExternalStore } from 'react';
import { logExtras } from '../../lib/climb-videos/log-extras';
import { useSocialWords } from '../comments/use-social-words';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { useRowLogs } from './use-row-logs';

/** The likes and comments of a few logs together, as far as the server told. */
export function socialOf(logs: readonly string[]): { likes: number; comments: number } {
  const known = logs.map((uuid) => logExtras.get(uuid));
  return {
    likes: known.reduce((sum, extras) => sum + (extras?.likeCount ?? 0), 0),
    comments: known.reduce((sum, extras) => sum + (extras?.commentCount ?? 0), 0),
  };
}

/**
 * "2 likes · 1 comment" for one row of a logbook, over all of the logs behind it. Null without any, while the
 * option is off, and until the list has an answer (`useLogExtras`). The row draws again only when its own numbers
 * change.
 */
export function useRowSocial(ascent: LogbookGroupUnit, isShown: boolean): string | null {
  const logs = useRowLogs(ascent, isShown);
  const words = useSocialWords();
  const subscribe = useCallback((listener: () => void) => logExtras.subscribe(logs, listener), [logs]);
  // As text, which is the same value for as long as the numbers are.
  const read = () => {
    const { likes, comments } = socialOf(logs);
    return `${likes} ${comments}`;
  };
  const [likes, comments] = useSyncExternalStore(subscribe, read, read).split(' ').map(Number);
  return words(likes, comments);
}
