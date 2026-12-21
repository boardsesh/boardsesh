import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { BUCKET_ENV_PREFIX, STORAGE_BUCKETS } from '../bucket-config';
import { presignGetObject, resetStorageClients } from '../s3';

vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// Keep the real SDK and presigner: a mocked client cannot catch its ambient
// endpoint resolution, which otherwise reintroduces the retired AWS_* fallback.
describe('named storage endpoint isolation', () => {
  beforeEach(() => {
    resetStorageClients();
    for (const name of Object.keys(process.env)) {
      if (/^(MEDIA|PRIVATE|SNAPSHOTS)_/.test(name)) {
        vi.stubEnv(name, undefined);
      }
    }
    vi.stubEnv('AWS_ENDPOINT_URL', undefined);
    vi.stubEnv('AWS_ENDPOINT_URL_S3', undefined);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'retired-access-key');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'retired-secret-key');
    for (const bucket of STORAGE_BUCKETS) {
      const prefix = BUCKET_ENV_PREFIX[bucket];
      vi.stubEnv(`${prefix}_S3_BUCKET_NAME`, `boardsesh-test-${bucket}`);
      vi.stubEnv(`${prefix}_AWS_REGION`, 'us-east-1');
      vi.stubEnv(`${prefix}_AWS_ACCESS_KEY_ID`, 'named-access-key');
      vi.stubEnv(`${prefix}_AWS_SECRET_ACCESS_KEY`, 'named-secret-key');
    }
  });

  afterEach(() => {
    resetStorageClients();
    vi.unstubAllEnvs();
  });

  describe.each(['AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3'])('%s', (ambientEndpointName) => {
    it.each(STORAGE_BUCKETS)('cannot redirect the named %s bucket to the retired provider', async (bucket) => {
      vi.stubEnv(ambientEndpointName, 'https://retired.example.invalid');

      const { url } = await presignGetObject(bucket, 'endpoint-isolation.json');
      const signedUrl = new URL(url);

      expect(signedUrl.hostname).toBe(`boardsesh-test-${bucket}.s3.us-east-1.amazonaws.com`);
      expect(signedUrl.searchParams.get('X-Amz-Credential')).toMatch(/^named-access-key\//);
    });
  });

  it.each(['PRIVATE_AWS_ENDPOINT_URL', 'PRIVATE_AWS_ENDPOINT_URL_S3'])(
    'keeps the explicit R2 endpoint supplied through %s',
    async (scopedEndpointName) => {
      vi.stubEnv('AWS_ENDPOINT_URL', 'https://retired.example.invalid');
      vi.stubEnv('AWS_ENDPOINT_URL_S3', 'https://other-retired.example.invalid');
      vi.stubEnv(scopedEndpointName, 'https://synthetic-account.r2.cloudflarestorage.com');
      vi.stubEnv('PRIVATE_AWS_REGION', 'auto');

      const { url } = await presignGetObject('private', 'endpoint-isolation.json');
      const signedUrl = new URL(url);

      expect(signedUrl.hostname).toBe('boardsesh-test-private.synthetic-account.r2.cloudflarestorage.com');
      expect(signedUrl.searchParams.get('X-Amz-Credential')).toMatch(/^named-access-key\//);
    },
  );
});
