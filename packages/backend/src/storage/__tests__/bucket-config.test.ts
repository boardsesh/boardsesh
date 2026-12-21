import { describe, expect, it } from 'vite-plus/test';
import { describeBucketConfig, isBucketConfigured, readBucketConfig, type StorageBucket } from '../bucket-config';

/** Retained deployment variables must never reactivate the retired bucket. */
const LEGACY: Record<string, string> = {
  AWS_S3_BUCKET_NAME: 'structured-parcel-ei3jl8g',
  AWS_ENDPOINT_URL: 'https://t3.storageapi.dev',
  AWS_DEFAULT_REGION: 'sjc',
  AWS_ACCESS_KEY_ID: 'legacy-key',
  AWS_SECRET_ACCESS_KEY: 'legacy-secret',
};

const R2_MEDIA: Record<string, string> = {
  MEDIA_S3_BUCKET_NAME: 'boardsesh-user-media',
  MEDIA_AWS_ENDPOINT_URL: 'https://acct123.r2.cloudflarestorage.com',
  MEDIA_AWS_REGION: 'auto',
  MEDIA_AWS_ACCESS_KEY_ID: 'media-key',
  MEDIA_AWS_SECRET_ACCESS_KEY: 'media-secret',
  MEDIA_DISABLE_ACL: 'true',
  MEDIA_PUBLIC_BASE_URL: 'https://media.boardsesh.com',
};

describe('readBucketConfig — named buckets only', () => {
  it.each<StorageBucket>(['media', 'private', 'snapshots'])('ignores bare AWS_* names for %s', (bucket) => {
    expect(readBucketConfig(bucket, LEGACY)).toBeNull();
    expect(isBucketConfigured(bucket, LEGACY)).toBe(false);
  });

  it('returns null when nothing is configured, so local development can use disk', () => {
    expect(readBucketConfig('media', {})).toBeNull();
    expect(isBucketConfigured('media', {})).toBe(false);
  });

  it.each([
    'AWS_ENDPOINT_URL',
    'AWS_ENDPOINT_URL_S3',
    'AWS_REGION',
    'AWS_DEFAULT_REGION',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'PUBLIC_BASE_URL',
    'DISABLE_ACL',
    'S3_FORCE_PATH_STYLE',
  ])('rejects a missing bucket name when MEDIA_%s is set', (suffix) => {
    const env = { ...LEGACY, [`MEDIA_${suffix}`]: 'configured' };
    expect(() => readBucketConfig('media', env)).toThrow(/MEDIA_S3_BUCKET_NAME is not set/);
    expect(isBucketConfigured('media', env)).toBe(true);
  });

  it('ignores unrelated fields sharing a prefix', () => {
    expect(readBucketConfig('media', { ...LEGACY, MEDIA_UNRELATED: 'configured' })).toBeNull();
  });
});

describe('readBucketConfig — prefixed mode', () => {
  it('selects the named bucket despite retained bare AWS_* variables', () => {
    const config = readBucketConfig('media', { ...LEGACY, ...R2_MEDIA });

    expect(config).toEqual({
      bucketName: 'boardsesh-user-media',
      endpointUrl: 'https://acct123.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'media-key',
      secretAccessKey: 'media-secret',
      forcePathStyle: false,
      publicBaseUrl: 'https://media.boardsesh.com',
      defaultAcl: null,
      source: 'prefixed',
    });
  });

  it('resolves each handle independently from the same environment', () => {
    const env = {
      ...LEGACY,
      ...R2_MEDIA,
      PRIVATE_S3_BUCKET_NAME: 'boardsesh-user-private',
      PRIVATE_AWS_ACCESS_KEY_ID: 'private-key',
      PRIVATE_AWS_SECRET_ACCESS_KEY: 'private-secret',
    };

    expect(readBucketConfig('media', env)?.bucketName).toBe('boardsesh-user-media');
    expect(readBucketConfig('private', env)?.bucketName).toBe('boardsesh-user-private');
    expect(readBucketConfig('snapshots', env)).toBeNull();
  });

  it('NEVER falls back to legacy credentials for a prefixed bucket', () => {
    // Mixing would point one bucket's name at another bucket's credentials and
    // fail at request time with an opaque 403 instead of at boot.
    expect(() => readBucketConfig('media', { ...LEGACY, MEDIA_S3_BUCKET_NAME: 'boardsesh-user-media' })).toThrow(
      /MEDIA_AWS_ACCESS_KEY_ID and MEDIA_AWS_SECRET_ACCESS_KEY are missing/,
    );
  });

  it('names the single missing credential when only one is absent', () => {
    const env = { ...LEGACY, ...R2_MEDIA };
    delete env.MEDIA_AWS_SECRET_ACCESS_KEY;
    expect(() => readBucketConfig('media', env)).toThrow(/MEDIA_AWS_SECRET_ACCESS_KEY is missing/);
  });

  it('defaults the private bucket to NO acl even without PRIVATE_DISABLE_ACL', () => {
    // Private storage must not depend on remembering an ACL flag.
    const env = {
      ...LEGACY,
      PRIVATE_S3_BUCKET_NAME: 'boardsesh-user-private',
      PRIVATE_AWS_ACCESS_KEY_ID: 'private-key',
      PRIVATE_AWS_SECRET_ACCESS_KEY: 'private-secret',
    };
    expect(readBucketConfig('private', env)?.defaultAcl).toBeNull();
    // ...but it stays explicitly overridable in both directions.
    expect(readBucketConfig('private', { ...env, PRIVATE_DISABLE_ACL: 'false' })?.defaultAcl).toBe('public-read');
  });

  it('accepts the storage console exported names as aliases', () => {
    const env = { ...LEGACY, ...R2_MEDIA };
    delete env.MEDIA_AWS_ENDPOINT_URL;
    delete env.MEDIA_AWS_REGION;
    const config = readBucketConfig('media', {
      ...env,
      MEDIA_AWS_ENDPOINT_URL_S3: 'https://acct123.r2.cloudflarestorage.com',
      MEDIA_AWS_DEFAULT_REGION: 'wnam',
    });
    expect(config?.endpointUrl).toBe('https://acct123.r2.cloudflarestorage.com');
    expect(config?.region).toBe('wnam');
  });

  it('defaults the region to auto when a prefixed bucket names none', () => {
    const env = { ...LEGACY, ...R2_MEDIA };
    delete env.MEDIA_AWS_REGION;
    expect(readBucketConfig('media', env)?.region).toBe('auto');
  });

  it('strips trailing slashes so callers can always join with a single /', () => {
    const config = readBucketConfig('media', {
      ...LEGACY,
      ...R2_MEDIA,
      MEDIA_PUBLIC_BASE_URL: 'https://media.boardsesh.com///',
      MEDIA_AWS_ENDPOINT_URL: 'https://acct123.r2.cloudflarestorage.com/',
    });
    expect(config?.publicBaseUrl).toBe('https://media.boardsesh.com');
    expect(config?.endpointUrl).toBe('https://acct123.r2.cloudflarestorage.com');
  });

  it('treats a whitespace-only value as unset', () => {
    expect(readBucketConfig('media', { ...LEGACY, MEDIA_S3_BUCKET_NAME: '   ' })).toBeNull();
  });

  it('rejects an unparseable boolean rather than guessing', () => {
    expect(() => readBucketConfig('media', { ...LEGACY, ...R2_MEDIA, MEDIA_DISABLE_ACL: 'yes' })).toThrow(
      /MEDIA_DISABLE_ACL must be 'true' or 'false'/,
    );
  });

  it('allows path-style to be forced back on for a prefixed bucket', () => {
    expect(
      readBucketConfig('media', { ...LEGACY, ...R2_MEDIA, MEDIA_S3_FORCE_PATH_STYLE: 'true' })?.forcePathStyle,
    ).toBe(true);
  });
});

describe('readBucketConfig — R2 endpoint detection', () => {
  it('suppresses ACLs for an R2 endpoint without needing the flag', () => {
    // R2 answers x-amz-acl with 501, so a media bucket that forgot
    // MEDIA_DISABLE_ACL would fail 100% of its uploads. The endpoint knows.
    const { MEDIA_DISABLE_ACL: _omitted, ...withoutFlag } = R2_MEDIA;
    expect(readBucketConfig('media', { ...LEGACY, ...withoutFlag })?.defaultAcl).toBeNull();
  });

  it('still sends ACLs for a non-R2 prefixed endpoint', () => {
    const { MEDIA_DISABLE_ACL: _omitted, ...withoutFlag } = R2_MEDIA;
    const env = { ...LEGACY, ...withoutFlag, MEDIA_AWS_ENDPOINT_URL: 'http://localhost:9000' };
    expect(readBucketConfig('media', env)?.defaultAcl).toBe('public-read');
  });

  it('does not match a lookalike hostname', () => {
    const { MEDIA_DISABLE_ACL: _omitted, ...withoutFlag } = R2_MEDIA;
    const env = {
      ...LEGACY,
      ...withoutFlag,
      MEDIA_AWS_ENDPOINT_URL: 'https://evil-r2.cloudflarestorage.com.example.net',
    };
    expect(readBucketConfig('media', env)?.defaultAcl).toBe('public-read');
  });
});

describe('readBucketConfig — public base URL validation', () => {
  it('rejects a plain-HTTP public base', () => {
    // Every value built from this is persisted or served in an <img src>, so
    // an http:// typo silently downgrades the whole site rather than failing.
    expect(() =>
      readBucketConfig('media', { ...LEGACY, ...R2_MEDIA, MEDIA_PUBLIC_BASE_URL: 'http://media.boardsesh.com' }),
    ).toThrow(/MEDIA_PUBLIC_BASE_URL must be https/);
  });

  it('rejects a value that is not an absolute URL', () => {
    expect(() =>
      readBucketConfig('media', { ...LEGACY, ...R2_MEDIA, MEDIA_PUBLIC_BASE_URL: 'media.boardsesh.com' }),
    ).toThrow(/must be an absolute URL/);
  });

  it('allows plain HTTP on localhost for development', () => {
    expect(
      readBucketConfig('media', { ...LEGACY, ...R2_MEDIA, MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/media' })
        ?.publicBaseUrl,
    ).toBe('http://localhost:9000/media');
  });
});

describe('isBucketConfigured', () => {
  it('reports a half-configured bucket as configured, so the mistake surfaces', () => {
    // Returning false here would silently degrade to local-disk storage in
    // production, which is a far worse failure than a loud throw at first use.
    expect(isBucketConfigured('media', { ...LEGACY, MEDIA_S3_BUCKET_NAME: 'boardsesh-user-media' })).toBe(true);
  });
});

describe('describeBucketConfig', () => {
  it('summarises the resolution without leaking credentials', () => {
    const config = readBucketConfig('media', { ...LEGACY, ...R2_MEDIA });
    const line = describeBucketConfig('media', config!);

    expect(line).toContain('bucket=boardsesh-user-media');
    expect(line).toContain('source=prefixed');
    expect(line).toContain('acl=none');
    expect(line).toContain('public=https://media.boardsesh.com');
    expect(line).not.toContain('media-secret');
    expect(line).not.toContain('media-key');
  });
});
