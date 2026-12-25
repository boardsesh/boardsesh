import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isVideoGone } from '../../lib/climb-videos/is-video-gone';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import type { ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';

const MINUTE = 60_000;
/** Links that ran out make a player hang rather than fail, so new ones come just before that. */
const RENEW_BEFORE = MINUTE;
/** They last an hour at least. This keeps a phone with a wrong clock from asking all the time. */
const RENEW_NOT_BEFORE = 55 * MINUTE;
/** Links this new that don't play are not old links. */
const STILL_NEW = 30_000;

/** Where the links come from. It has to be the same function each time. */
export type AskForLinks = (id: string) => Promise<ClimbVideoPlayback>;

type LinksState = {
  links: ClimbVideoPlayback | null;
  /** Counts the answers. Another answer is another player. */
  serial: number;
  /** `gone`: this video can't be watched any more, whatever they try. */
  problem: 'gone' | 'failed' | null;
};

export type VideoLinks = LinksState & {
  /** The player stopped. After it played, or a long time away, those are links that ran out: it goes on with new ones. */
  onBroke: (hadPlayed: boolean) => void;
  tryAgain: () => void;
};

/**
 * The links a hosted video plays from, asked for when it opens and again before they run out. They are
 * keys to the video, so they stay in here: never in the query cache, never in a log.
 */
export function useVideoLinks(id: string, isWanted: boolean, askForLinks: AskForLinks): VideoLinks {
  const client = useQueryClient();
  const [state, setState] = useState<LinksState>({ links: null, serial: 0, problem: null });
  /** Only the last request counts, and none once the screen is gone. */
  const asked = useRef(0);
  const answeredAt = useRef(0);

  /** Resolves false when it has to be asked again, which a quiet one says to nobody else. */
  const ask = useCallback(
    async (isQuiet: boolean): Promise<boolean> => {
      asked.current += 1;
      const mine = asked.current;
      try {
        const links = await askForLinks(id);
        if (mine === asked.current) {
          answeredAt.current = Date.now();
          setState(({ serial }) => ({ links, serial: serial + 1, problem: null }));
        }
        return true;
      } catch (error) {
        if (mine !== asked.current) {
          return true;
        }
        if (isVideoGone(error)) {
          setState((last) => ({ ...last, links: null, problem: 'gone' }));
          refreshVideoLists(client);
          return true;
        }
        if (!isQuiet) {
          setState((last) => ({ ...last, problem: 'failed' }));
        }
        return false;
      }
    },
    [id, client, askForLinks],
  );

  const { links, serial } = state;
  useEffect(() => {
    if (isWanted) {
      void ask(false);
    } else {
      // Whoever comes back to it gets new links, and one player for those. That it is gone stays true.
      setState((last) => {
        const problem = last.problem === 'gone' ? last.problem : null;
        return last.links || last.problem !== problem ? { ...last, links: null, problem } : last;
      });
    }
    return () => {
      asked.current += 1;
    };
  }, [isWanted, ask]);

  const expiresAt = links?.expiresAt;
  useEffect(() => {
    if (!isWanted || expiresAt === undefined) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const renewIn = (ms: number) => {
      // What is on screen may still play when this fails, so nothing is said about it.
      const renew = async () => {
        if (!(await ask(true)) && timer !== undefined) {
          renewIn(MINUTE);
        }
      };
      timer = setTimeout(() => void renew(), ms);
    };
    const left = Date.parse(expiresAt) - Date.now() - RENEW_BEFORE;
    renewIn(Math.max(RENEW_NOT_BEFORE, left || 0));
    return () => {
      clearTimeout(timer);
      timer = undefined;
    };
  }, [isWanted, expiresAt, serial, ask]);

  const tryAgain = useCallback(() => {
    setState((last) => ({ ...last, problem: null, links: null }));
    void ask(false);
  }, [ask]);
  const onBroke = useCallback(
    (hadPlayed: boolean) => {
      const now = Date.now();
      const mayHaveRunOut = hadPlayed || (expiresAt !== undefined && now > Date.parse(expiresAt));
      if (mayHaveRunOut && now - answeredAt.current > STILL_NEW) {
        tryAgain();
      } else {
        setState((last) => ({ ...last, problem: 'failed' }));
      }
    },
    [expiresAt, tryAgain],
  );
  return { ...state, onBroke, tryAgain };
}
