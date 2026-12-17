// https://developers.facebook.com/documentation/instagram-platform/content-publishing
// Instagram Login uses graph.instagram.com and the Instagram professional account ID.
const GRAPH = 'https://graph.instagram.com/v27.0';
const MAX_RETRIES = 3;

export class InstagramError extends Error {
  constructor(
    message: string,
    readonly transient = false,
  ) {
    super(message);
  }
}

function recordOf(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

export function instagramId(input: unknown): input is string {
  return typeof input === 'string' && /^\d{1,30}$/.test(input);
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

/** Only for operations which cannot post a Reel, or a confirmed unpublished attempt. */
export async function retryTransient<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof InstagramError) || !error.transient || attempt >= MAX_RETRIES) {
        throw error;
      }
      await wait(1000 * 2 ** attempt);
    }
  }
}

// Never include the request URL, a raw response or a fetch error in the CI log.
async function request(url: URL, options: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    body = await response.json().catch(() => undefined);
  } catch {
    throw new InstagramError('Instagram did not respond.', true);
  }
  const payload = recordOf(body) ? body : undefined;
  if (!response.ok || !payload || payload.error !== undefined) {
    const details = recordOf(payload?.error) ? payload.error : undefined;
    if (response.status === 401 || details?.code === 190) {
      throw new InstagramError('Instagram access expired or was revoked. Replace INSTAGRAM_ACCESS_TOKEN.');
    }
    const transient =
      response.status === 429 || response.status >= 500 || response.status === 408 || details?.is_transient === true;
    const code = typeof details?.code === 'number' ? `, code ${details.code}` : '';
    throw new InstagramError(`Instagram request failed (HTTP ${response.status}${code}).`, transient);
  }
  return payload;
}

export async function refreshToken(token: string): Promise<string> {
  // Meta requires both parameters on the unversioned refresh endpoint.
  const endpoint = new URL('https://graph.instagram.com/refresh_access_token');
  endpoint.searchParams.set('grant_type', 'ig_refresh_token');
  endpoint.searchParams.set('access_token', token);
  const result = await request(endpoint, {});
  if (
    typeof result.access_token !== 'string' ||
    !result.access_token ||
    typeof result.expires_in !== 'number' ||
    result.expires_in <= 0
  ) {
    throw new InstagramError('Instagram returned an invalid token refresh response.');
  }
  return result.access_token;
}

export class Instagram {
  constructor(
    private readonly userId: string,
    private readonly token: string,
  ) {}

  private call(path: string, body?: Record<string, string | boolean>) {
    return request(new URL(`${GRAPH}/${path}`), {
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  }

  async createContainer(videoUrl: string, caption: string, shareToFeed: boolean) {
    const { id } = await this.call(`${this.userId}/media`, {
      media_type: 'REELS',
      video_url: videoUrl,
      caption,
      share_to_feed: shareToFeed,
    });
    if (!instagramId(id)) {
      throw new InstagramError('Instagram did not return a container ID.');
    }
    return id;
  }

  async status(containerId: string, phase: 'prepare' | 'reconcile') {
    // FINISHED means "ready". It does not prove that an earlier media_publish failed.
    let failures = 0;
    for (let poll = 0; poll < 5; poll++) {
      if (poll > 0) {
        await wait(60_000);
      }
      let status: unknown;
      try {
        status = (await this.call(`${containerId}?fields=status_code`)).status_code;
      } catch (error) {
        if (!(error instanceof InstagramError) || !error.transient) {
          throw error;
        }
        if (failures++ < MAX_RETRIES) {
          continue;
        }
        throw new InstagramError('Instagram status check failed. Verify credentials and retry.');
      }
      if (status === 'PUBLISHED' || status === 'ERROR' || status === 'EXPIRED') {
        return status;
      }
      if (status === 'FINISHED' && phase === 'prepare') {
        return status;
      }
    }
    throw new InstagramError('Instagram did not confirm the container status in time.');
  }

  async publish(containerId: string) {
    const result = await this.call(`${this.userId}/media_publish`, { creation_id: containerId });
    if (!instagramId(result.id)) {
      throw new InstagramError('Instagram did not return a published media ID.');
    }
    return { mediaId: result.id, captionMissing: result.config_issue === 'CAPTION_NOT_ATTACHED' };
  }

  async permalink(mediaId: string) {
    const { permalink } = await this.call(`${mediaId}?fields=permalink`);
    if (!isPermalink(permalink)) {
      throw new InstagramError('Instagram did not return a valid permalink.');
    }
    return permalink;
  }
}

export function isPermalink(input: unknown): input is string {
  return typeof input === 'string' && /^https:\/\/(?:www\.)?instagram\.com\/(?:reel|p)\/[\w-]+\/?$/.test(input);
}
