import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { instagramId, refreshToken } from './instagram-api';

export type InstagramStore = { client: S3Client; bucket: string };

export function accountId(): string {
  const userId = process.env.INSTAGRAM_USER_ID;
  if (!instagramId(userId)) {
    throw new Error('Set INSTAGRAM_USER_ID to the numeric Instagram professional account ID.');
  }
  return userId;
}

export async function readState({ client, bucket }: InstagramStore, key: string) {
  try {
    const { Body, ETag } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!Body || !ETag) {
      throw new Error('Incomplete Instagram state.');
    }
    return { body: await Body.transformToString(), etag: ETag };
  } catch (error) {
    if (error instanceof Error && error.name === 'NoSuchKey') {
      return undefined;
    }
    throw new Error('Cannot read private Instagram state. Check the R2 bucket and credentials.');
  }
}

// R2 evaluates the precondition atomically. Even a worker that lost a successful
// write response must stop and reread the object before resuming.
export async function saveState({ client, bucket }: InstagramStore, key: string, body: string, previousEtag?: string) {
  try {
    const { ETag } = await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: 'application/octet-stream',
        CacheControl: 'no-store',
        ...(previousEtag ? { IfMatch: previousEtag } : { IfNoneMatch: '*' }),
      }),
    );
    if (!ETag) {
      throw new Error('Missing Instagram state ETag.');
    }
    return ETag;
  } catch {
    throw new Error('Instagram state changed concurrently or could not be saved. Rerun to reconcile.');
  }
}

// Each new bootstrap token gets its own location. Rotating the GitHub secret
// invalidates older refreshes, even if a scheduled job is still running.
async function credentials(store: InstagramStore, userId: string) {
  const bootstrap = process.env.INSTAGRAM_ACCESS_TOKEN?.trim();
  if (!bootstrap) {
    throw new Error('Set INSTAGRAM_ACCESS_TOKEN to a long-lived Instagram Login token.');
  }
  const fingerprint = createHash('sha256').update(bootstrap).digest('hex');
  const key = `instagram/${userId}/tokens/${fingerprint}`;
  const encryptionKey = Buffer.from(hkdfSync('sha256', bootstrap, userId, 'boardsesh/instagram-refresh/v1', 32));
  const saved = await readState(store, key);
  if (!saved) {
    return { key, encryptionKey, token: bootstrap };
  }
  try {
    const sealed = Buffer.from(saved.body, 'base64');
    const decrypt = createDecipheriv('aes-256-gcm', encryptionKey, sealed.subarray(0, 12));
    decrypt.setAuthTag(sealed.subarray(12, 28));
    const token = decrypt.update(sealed.subarray(28), undefined, 'utf8') + decrypt.final('utf8');
    return { key, encryptionKey, token, etag: saved.etag };
  } catch {
    throw new Error('Cannot open the saved Instagram token. Replace INSTAGRAM_ACCESS_TOKEN.');
  }
}

export async function accessToken(store: InstagramStore, userId: string): Promise<string> {
  return (await credentials(store, userId)).token;
}

/** Run weekly on main. Instagram accepts unexpired tokens at least 24 hours old. */
export async function refreshInstagramToken(store: InstagramStore): Promise<void> {
  const { token, key, encryptionKey, etag } = await credentials(store, accountId());
  const refreshed = await refreshToken(token);
  const nonce = randomBytes(12);
  const encrypt = createCipheriv('aes-256-gcm', encryptionKey, nonce);
  const encrypted = Buffer.concat([encrypt.update(refreshed, 'utf8'), encrypt.final()]);
  const sealed = Buffer.concat([nonce, encrypt.getAuthTag(), encrypted]).toString('base64');
  await saveState(store, key, sealed, etag);
}
