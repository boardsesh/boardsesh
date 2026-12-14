/**
 * The one place backend code talks to the GitHub REST API.
 *
 * Auth is a GitHub App installation token (see `github-app-auth.ts`), so every
 * write lands as the bot rather than under a person's account.
 *
 * Two consumers today: `services/github-feedback.ts` (opens an issue per bug
 * report) and `services/github-qa.ts` (reads open PRs, comments a tester's
 * verdict, swaps its label). They shared header-building and label-creation
 * code by copy, so it lives here instead.
 *
 * Nothing in this module throws for a non-2xx response — callers decide. The
 * one exception is `githubRequest`, which surfaces the failure as a
 * `GithubRequestError` so a caching reader can negative-cache on the status and
 * a mirror that just lost a write can report why.
 */

import { getInstallationAccessToken } from './github-app-auth';
import { GithubRequestError, formatGithubErrorDetail, readGithubErrorDetail } from './github-error';
import { logger } from '../utils/logger';

export const GITHUB_API = 'https://api.github.com';

export const DEFAULT_GITHUB_REPO = 'boardsesh/boardsesh';

/**
 * Colors mirror the TestFlight→issues sync (scripts/testflight-feedback-to-issues.ts)
 * so labels created by either path look consistent. `qa-approved` / `qa-declined`
 * reuse the green/red the tracker already uses for pass/fail signals.
 */
export const LABEL_COLORS: Record<string, string> = {
  bug: 'd73a4a',
  'user-feedback': 'fbca04',
  ios: '1d76db',
  android: '0e8a16',
  web: '5319e7',
  'qa-approved': '0e8a16',
  'qa-declined': 'd73a4a',
  backend: '006b75',
};

export function githubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'boardsesh-backend',
  };
}

/**
 * Best-effort: create each label if it doesn't exist. 422 = already exists (the
 * common case), which is fine. Failures here never block the caller's write.
 */
export async function ensureLabels(owner: string, repo: string, token: string, labels: string[]): Promise<void> {
  for (const label of labels) {
    try {
      const response = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/labels`, {
        method: 'POST',
        headers: githubHeaders(token),
        body: JSON.stringify({ name: label, color: LABEL_COLORS[label] ?? 'ededed' }),
      });
      if (!response.ok && response.status !== 422) {
        // Through the shared reader, not a raw `response.text()`: this line goes
        // to the log drain, and an echoed request can carry the installation
        // token that authenticated it.
        const detail = await readGithubErrorDetail(response);
        logger.warn(`[github] ensureLabel ${label}: ${formatGithubErrorDetail(detail)}`);
      }
    } catch (error) {
      logger.warn(`[github] ensureLabel ${label} error:`, error);
    }
  }
}

/**
 * A single GitHub REST call, JSON in and out. Throws a {@link GithubRequestError}
 * on a non-2xx, carrying the status, the request id and the response body so a
 * caller can negative-cache on the status AND explain the failure afterwards.
 *
 * The body used to be dropped here on the grounds that GitHub echoes the
 * request in some error shapes and could hand back the token that signed it.
 * It is redacted now instead of discarded (`redactGithubErrorBody`): a 403 that
 * silently ate three QA verdicts was unexplainable precisely because GitHub's
 * own `message` never made it off the wire.
 *
 * `token` is optional: the public repo answers unauthenticated reads at 60/hr
 * per IP, which the caching readers stay under. Writes always need one.
 */
export async function githubRequest<T>(path: string, init?: RequestInit, token?: string): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'boardsesh-backend',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${GITHUB_API}${path}`, {
    ...init,
    headers: { ...headers, ...((init?.headers as Record<string, string> | undefined) ?? {}) },
  });
  if (!response.ok) {
    throw new GithubRequestError(init?.method ?? 'GET', path, await readGithubErrorDetail(response));
  }
  // 204 No Content (label DELETE) has no body to parse.
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/**
 * First env var that actually holds something.
 *
 * `??` is the wrong operator for this: `.env.development` ships `QA_GITHUB_TOKEN=`
 * and a deploy dashboard hands back `''` for a variable someone cleared, both of
 * which are "set" to `??` and would shadow the fallback — an empty
 * `QA_GITHUB_REPO` would leave the reader asking GitHub for `/repos//pulls`
 * forever. Trimmed too, because a pasted secret carries a trailing newline more
 * often than anyone would like.
 */
function firstConfiguredValue(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return undefined;
}

/**
 * The token every GitHub write in this backend uses: an installation token for
 * the Boardsesh Feedback Bot App, scoped to {@link resolveGithubRepo}.
 *
 * Undefined when the App is not configured (local dev, or a deploy whose key
 * expired), in which case reads fall back to anonymous and writes no-op — the
 * `qa_verdicts` / `app_feedback` row is the record either way.
 *
 * Scoped to {@link resolveGithubRepo}, which is why both features have to point
 * at the same repo — see that function.
 *
 * Async because the token is minted, not read from the environment. It is
 * cached for its full hour, so the await is a no-op on all but the first call.
 */
export async function resolveGithubToken(): Promise<string | undefined> {
  return getInstallationAccessToken(resolveGithubRepo());
}

/**
 * `owner/name` every GitHub call in this backend targets. Overridable for forks.
 *
 * One repo for both features, not one each. The App installation token is
 * minted for THIS repo, so a bug report pointed at a different one would carry
 * a token for the wrong installation and 404 on every POST. `QA_GITHUB_REPO`
 * and `FEEDBACK_GITHUB_REPO` are kept as two names for one value — setting them
 * to different repos is no longer a supported configuration, where under the
 * old PAT it merely worked by accident.
 */
export function resolveGithubRepo(): string {
  return firstConfiguredValue(process.env.QA_GITHUB_REPO, process.env.FEEDBACK_GITHUB_REPO) ?? DEFAULT_GITHUB_REPO;
}
