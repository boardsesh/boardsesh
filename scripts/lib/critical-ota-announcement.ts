import {
  criticalOtaEnvironment,
  parseCriticalOtaNotification,
  type CriticalOtaNotification,
} from '../../packages/shared-schema/src/critical-ota-notification.ts';

/** Called only after both frozen exports have been published and reverified. */
export async function publishCriticalOtaAnnouncements(options: {
  announcements: CriticalOtaNotification[];
  repository: string;
  sourceSha: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(options.repository) || !/^[a-f\d]{40}$/.test(options.sourceSha) || !options.token)
    throw new Error('Critical OTA announcement requires repository, source SHA and GitHub token');
  const fetchImpl = options.fetchImpl ?? fetch;
  const request = async (path: string, body: unknown): Promise<unknown> => {
    const response = await fetchImpl(`https://api.github.com/repos/${options.repository}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Critical OTA announcement failed: HTTP ${response.status}`);
    return response.json();
  };
  for (const announcement of options.announcements) {
    if (!parseCriticalOtaNotification(announcement)) throw new Error('Invalid critical OTA announcement');
    const deployment = await request('/deployments', {
      ref: options.sourceSha,
      environment: criticalOtaEnvironment(announcement.platform, announcement.runtimeVersion),
      auto_merge: false,
      required_contexts: [],
      transient_environment: false,
      production_environment: false,
      description: 'Critical stable OTA fix available',
      payload: announcement,
    });
    if (
      typeof deployment !== 'object' ||
      deployment === null ||
      !('id' in deployment) ||
      typeof deployment.id !== 'number' ||
      !Number.isSafeInteger(deployment.id) ||
      deployment.id <= 0
    )
      throw new Error('Missing critical OTA announcement deployment ID');
    await request(`/deployments/${deployment.id}/statuses`, {
      state: 'success',
      auto_inactive: false,
      description: 'Critical stable OTA verified',
    });
  }
}
