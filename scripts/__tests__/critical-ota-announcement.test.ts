import { describe, expect, it, vi } from 'vitest';
import { publishCriticalOtaAnnouncements } from '../lib/critical-ota-announcement';

const announcement = {
  schemaVersion: 1 as const,
  platform: 'ios' as const,
  runtimeVersion: 'a'.repeat(40),
  updateId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  publishedAt: '2026-12-08T00:00:00.000Z',
};
const options = {
  announcements: [announcement],
  repository: 'boardsesh/boardsesh',
  sourceSha: 'b'.repeat(40),
  token: 'github-token',
};

describe('critical OTA announcements', () => {
  it('publishes the verified runtime/update identity and marks its snapshot successful', async () => {
    const fetchMock = vi
      .fn<(input: unknown, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ id: 123 }))
      .mockResolvedValueOnce(Response.json({}));
    await publishCriticalOtaAnnouncements({ ...options, fetchImpl: (input, init) => fetchMock(input, init) });
    const deploymentBody = fetchMock.mock.calls[0][1]?.body;
    if (typeof deploymentBody !== 'string') throw new Error('Expected serialized deployment');
    const body = JSON.parse(deploymentBody) as Record<string, unknown>;
    expect(body).toMatchObject({
      environment: `mobile-critical-ota-ios-${announcement.runtimeVersion}`,
      payload: announcement,
      auto_merge: false,
      production_environment: false,
    });
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://api.github.com/repos/boardsesh/boardsesh/deployments/123/statuses',
    );
    const statusBody = fetchMock.mock.calls[1][1]?.body;
    if (typeof statusBody !== 'string') throw new Error('Expected serialized deployment status');
    expect(JSON.parse(statusBody)).toMatchObject({
      state: 'success',
      auto_inactive: false,
    });
  });
  it('never marks a failed or invalid deployment successful', async () => {
    const fetchMock = vi
      .fn<(input: unknown, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(Response.json({ message: 'denied' }, { status: 403 }));
    await expect(
      publishCriticalOtaAnnouncements({ ...options, fetchImpl: (input, init) => fetchMock(input, init) }),
    ).rejects.toThrow('HTTP 403');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid publication identity before network writes', async () => {
    const fetchMock = vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>();
    await expect(
      publishCriticalOtaAnnouncements({ ...options, token: '', fetchImpl: (input, init) => fetchMock(input, init) }),
    ).rejects.toThrow('requires');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
