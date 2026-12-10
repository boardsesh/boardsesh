import AuroraClimbingClient from '../api/aurora-client';
import { fetchAuroraGymUser, type AuroraGymUser } from '../api/gym-walls-api';
import type { AuroraPin } from '../api/pins-api';
import { isAuroraRequestError, isTransientAuroraError } from '../api/errors';

import type { AuroraLocationBoardName } from './locations-sync';

/**
 * Aurora rate-limits per board app. Their published ceiling is 30 requests a
 * minute, so pace at one request every 2.1s and leave a little headroom — a
 * location crawl is a background chore, not something anyone waits on.
 */
const MIN_REQUEST_INTERVAL_MS = 2100;

/** Give up on a gym after this many transient failures and move on. */
const MAX_ATTEMPTS_PER_GYM = 3;

/**
 * Env credentials for the location crawl, per board app (Aurora accounts don't
 * span apps). Deliberately a DEDICATED account rather than one of the rotating
 * user credentials in `board_credentials`: a crawl of several thousand gyms
 * would spend a real climber's rate budget and, on failure, mark their
 * credential as failing in the sync ledger.
 */
export function auroraLocationCredentials(
  board: AuroraLocationBoardName,
  // A plain record, not NodeJS.ProcessEnv: this reads two string keys and
  // nothing else, and the repo's ProcessEnv requires NODE_ENV, which would make
  // every caller (and test) construct a fuller object than the function uses.
  env: Record<string, string | undefined> = process.env,
): { username: string; password: string } | undefined {
  const suffix = board.toUpperCase();
  const username = env[`AURORA_LOCATION_USERNAME_${suffix}`];
  const password = env[`AURORA_LOCATION_PASSWORD_${suffix}`];
  if (!username || !password) {
    return undefined;
  }
  return { username, password };
}

/** Wait `ms`, or reject with the signal's reason as soon as it aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Aurora answers a rejected session with 422, which `errors.ts` maps to
 * `invalid_credentials`. Indistinguishable from genuinely wrong credentials at
 * the request level — the difference is that we already logged in successfully
 * once, so the caller only treats it as an expiry mid-crawl.
 */
function isExpiredSessionError(error: unknown): boolean {
  return isAuroraRequestError(error) && error.code === 'invalid_credentials';
}

/**
 * Build the `fetchGymUser` function the location sync uses to read a gym's real
 * walls, or `undefined` when this board has no configured credentials — in
 * which case every gym falls back to the guessed default config, exactly as
 * before this existed. Dev and CI therefore need no secrets.
 *
 * A single gym's failure never aborts the crawl: transient errors are retried a
 * few times, then that gym is skipped and reported. One unreachable gym must
 * not cost us the other few thousand.
 */
export type GymUserFetcher = (pin: AuroraPin, signal?: AbortSignal) => Promise<AuroraGymUser | undefined>;

/**
 * A fetcher over a session the caller already holds.
 *
 * The sync daemon crawls with the SAME borrowed credential the shared sync is
 * already running on, so it must not log in again: a second session per cycle
 * would double the auth load on a real climber's account for no benefit. There
 * is deliberately no re-auth here either — a borrowed token that expires just
 * ends this slice, and the next cycle arrives with a freshly rotated one.
 */
export function createAuroraGymUserFetcherForToken(args: {
  board: AuroraLocationBoardName;
  token: string;
  log?: (message: string) => void;
}): GymUserFetcher {
  return pacedGymUserFetcher({
    board: args.board,
    getToken: () => args.token,
    refreshExpiredSession: async () => false,
    log: args.log,
  });
}

export async function createAuroraGymUserFetcher(args: {
  board: AuroraLocationBoardName;
  env?: Record<string, string | undefined>;
  log?: (message: string) => void;
}): Promise<GymUserFetcher | undefined> {
  const credentials = auroraLocationCredentials(args.board, args.env);
  if (!credentials) {
    args.log?.(
      `[aurora-locations] ${args.board}: no AURORA_LOCATION_USERNAME_${args.board.toUpperCase()} configured; using default board configs`,
    );
    return undefined;
  }

  const client = new AuroraClimbingClient({ boardName: args.board });

  const signIn = async (): Promise<string> => {
    const login = await client.signIn(credentials.username, credentials.password);
    // `LoginResponse.token` is optional in the shared type (the API answers in
    // two shapes), but signIn normalises both before returning; treat a missing
    // token as a failed login rather than crawling unauthenticated.
    if (!login.token) {
      throw new Error('Aurora login returned no session token');
    }
    return login.token;
  };

  let token: string;
  try {
    token = await signIn();
  } catch (error) {
    // A bad password must not fail the whole location sync — the map is more
    // useful with guessed configs than absent.
    args.log?.(
      `[aurora-locations] ${args.board}: location-crawl login failed, using default board configs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }

  // A full crawl runs for hours, so the session very plausibly expires part-way
  // through. Left unhandled, every gym after the expiry would quietly fall back
  // to the guessed config and look identical to "this gym has no walls". Aurora
  // reports a rejected session as 422 -> `invalid_credentials`, which is
  // non-transient, so it is caught here rather than by the retry loop: sign in
  // again and retry that gym. Once per gym, so genuinely bad credentials can't
  // spin.
  // Set when a re-login fails outright — wrong credentials, or Aurora's auth
  // endpoint down. Without it every remaining gym in a multi-thousand crawl
  // would still pay for a doomed lookup AND a doomed re-auth, doubling the
  // request count for the rest of a run that can no longer succeed.
  let sessionPermanentlyBroken = false;
  const refreshExpiredSession = async (): Promise<boolean> => {
    if (sessionPermanentlyBroken) {
      return false;
    }
    try {
      token = await signIn();
      args.log?.(`[aurora-locations] ${args.board}: session expired mid-crawl, signed in again`);
      return true;
    } catch (error) {
      sessionPermanentlyBroken = true;
      args.log?.(
        `[aurora-locations] ${args.board}: session expired and re-login failed, remaining gyms use default configs: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  };

  return pacedGymUserFetcher({
    board: args.board,
    getToken: () => token,
    refreshExpiredSession,
    isSessionBroken: () => sessionPermanentlyBroken,
    log: args.log,
  });
}

/**
 * The rate-paced, retrying read loop shared by both entry points.
 *
 * `nextRequestAtMs` is closure state shared by every call, which paces a
 * SEQUENTIAL caller correctly and nothing else: two overlapping calls can both
 * read it before either writes, see no wait, and fire back to back. Every caller
 * awaits each gym in turn precisely because Aurora rate-limits per board — keep
 * it that way rather than adding a queue here.
 */
function pacedGymUserFetcher(args: {
  board: AuroraLocationBoardName;
  getToken: () => string;
  refreshExpiredSession: () => Promise<boolean>;
  isSessionBroken?: () => boolean;
  log?: (message: string) => void;
}): GymUserFetcher {
  let nextRequestAtMs = 0;
  // A stop signal ends the pacing sleep and the request in flight, and is
  // rethrown as itself: a stopped job is not a failed gym to log and skip.
  return async (pin: AuroraPin, signal?: AbortSignal): Promise<AuroraGymUser | undefined> => {
    // Once the session is unrecoverable there is nothing left to try, so skip
    // straight to the default-config fallback rather than spending a request
    // per remaining gym.
    if (args.isSessionBroken?.()) {
      return undefined;
    }
    let sessionRefreshedForThisGym = false;
    // A successful re-auth must not consume the gym's last attempt: refreshing
    // on the final pass used to `continue` straight past the loop condition, so
    // the fresh session was thrown away unused and the gym fell back silently.
    // The refresh buys one extra pass, once.
    let attemptBudget = MAX_ATTEMPTS_PER_GYM;
    for (let attempt = 1; attempt <= attemptBudget; attempt += 1) {
      signal?.throwIfAborted();
      const waitMs = nextRequestAtMs - Date.now();
      if (waitMs > 0) {
        await sleep(waitMs, signal);
      }
      nextRequestAtMs = Date.now() + MIN_REQUEST_INTERVAL_MS;

      try {
        return await fetchAuroraGymUser(args.board, pin.id, args.getToken(), signal);
      } catch (error) {
        if (signal?.aborted) {
          throw signal.reason;
        }
        if (isExpiredSessionError(error) && !sessionRefreshedForThisGym) {
          sessionRefreshedForThisGym = true;
          if (await args.refreshExpiredSession()) {
            attemptBudget += 1;
            continue;
          }
          return undefined;
        }
        if (isAuroraRequestError(error) && error.code === 'rate_limited') {
          // Aurora told us how long to back off. Retrying inside this gym's
          // pacing window (a few seconds) would only spend more of that
          // budget, and swallowing it here would let the loop move on to
          // every remaining gym in the slice during the hold. Let it stop the
          // whole slice so the caller can honour the real Retry-After.
          throw error;
        }
        if (attempt >= attemptBudget || !isTransientAuroraError(error)) {
          args.log?.(
            `[aurora-locations] ${args.board}: could not read gym ${pin.id} (${pin.name ?? 'unnamed'}): ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return undefined;
        }
        // A transient non-rate-limit failure (network, timeout, 5xx): back off
        // a little further on a retry.
        nextRequestAtMs = Date.now() + MIN_REQUEST_INTERVAL_MS * (attempt + 1);
      }
    }
  };
}
