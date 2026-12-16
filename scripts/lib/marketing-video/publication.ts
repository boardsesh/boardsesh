import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { approvedOrigin, buckets, hasStatus, previewOrigin, putOnce, readObject, sha256 } from './storage';
import { renderIdentity } from './inputs';
import { archiveHintKey } from './capture-plan';
import { accountId } from './instagram-storage';
import { isPermalink } from './instagram-api';
import { publishedReel } from './instagram';
import { MAX_VIDEO_BYTES, type Project } from './project';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const instagramDecision = z
  .discriminatedUnion('action', [
    z.object({ action: z.literal('publish') }),
    z.object({ action: z.literal('already-published'), permalink: z.string().refine(isPermalink).optional() }),
  ])
  .nullable();
const cut = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  inputs: digest,
  instructions: digest,
  instagram: instagramDecision,
  sha256: digest,
  key: z.string().regex(/^previews\/\d+\/[0-9a-f-]+\/[a-f0-9]{64}\.mp4$/),
  created: z.number(),
});
export const review = z.object({
  pr: z.int().positive(),
  head: z.string().regex(/^[0-9a-f]{40}$/),
  cuts: z.array(cut),
});
export type Review = z.infer<typeof review>;
export type Cut = z.infer<typeof cut>;
type ReviewPlan = Pick<Cut, 'id' | 'inputs' | 'instructions' | 'instagram'>;

const day = 86400_000;

export function identify(project: Project, revision: string) {
  const destination = project.instagram ? { account: accountId(), ...project.instagram } : null;
  return { ...renderIdentity(project, revision), instructions: sha256(JSON.stringify(destination)) };
}

// Freeze what the PR will tell reviewers. Renewal must never turn an
// archive-only decision into publishing, even if the live ledger changes.
export async function planReview(client: S3Client, project: Project, revision: string): Promise<ReviewPlan> {
  const identity = identify(project, revision);
  if (!project.instagram) {
    return { ...identity, instagram: null };
  }
  const previous = await publishedReel({ client, bucket: buckets.state, postId: project.instagram.postId });
  const instagram: Cut['instagram'] = previous
    ? { action: 'already-published', ...(previous.permalink && { permalink: previous.permalink }) }
    : { action: 'publish' };
  return { ...identity, instagram };
}

export function reviewedPost(project: Project, entry: Cut) {
  return entry.instagram?.action === 'publish' ? project.instagram : undefined;
}

export function verifyReview(receipt: Review, pr: number, head: string, expected: ReturnType<typeof identify>[]) {
  if (receipt.pr !== pr || receipt.head !== head || receipt.cuts.length !== expected.length) {
    throw new Error('No matching review for this revision');
  }
  for (const [index, entry] of receipt.cuts.entries()) {
    const project = expected[index];
    if (
      entry.id !== project.id ||
      project.inputs !== entry.inputs ||
      entry.instructions !== project.instructions ||
      !entry.key.startsWith('previews/' + pr + '/') ||
      !entry.key.endsWith('/' + entry.sha256 + '.mp4')
    ) {
      throw new Error('Merged inputs do not match the preview for ' + entry.id);
    }
  }
}

export function verifyBytes(bytes: Buffer, expected: string) {
  if (
    !bytes.length ||
    bytes.length > MAX_VIDEO_BYTES ||
    bytes.toString('ascii', 4, 8) !== 'ftyp' ||
    sha256(bytes) !== expected
  ) {
    throw new Error('Video checksum, MP4 header or size failed verification');
  }
}

export async function checkPlayback(url: string, bytes: Buffer) {
  // Allow time for a newly published object to become available on its domain.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Range: 'bytes=0-31' },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (
        response.status === 206 &&
        response.headers.get('content-range') === `bytes 0-31/${bytes.length}` &&
        response.headers.get('content-type')?.startsWith('video/mp4') &&
        Buffer.from(await response.arrayBuffer()).equals(bytes.subarray(0, 32))
      ) {
        return;
      }
      if (!response.bodyUsed) {
        await response.body?.cancel();
      }
    } catch {
      // Retry the read only.
    }
    if (attempt < 3) {
      await delay(2000 * (attempt + 1));
    }
  }
  throw new Error('Cannot play the uploaded video at ' + url);
}

export async function readVideo(client: S3Client, entry: Cut) {
  const bytes = await readObject(client, buckets.previews, entry.key, MAX_VIDEO_BYTES);
  verifyBytes(bytes, entry.sha256);
  return bytes;
}

async function upload(client: S3Client, bucket: string, key: string, bytes: Buffer, expected: string) {
  const approved = bucket === buckets.approved;
  const origin = approved ? approvedOrigin : previewOrigin;
  const url = origin + '/' + key;
  verifyBytes(bytes, expected);
  await putOnce(client, bucket, key, bytes, 'video/mp4', approved ? 'public, max-age=31536000, immutable' : 'no-store');
  verifyBytes(await readObject(client, bucket, key, MAX_VIDEO_BYTES), expected);
  await checkPlayback(url, bytes);
  return url;
}

export async function preview(client: S3Client, pr: number, identity: ReviewPlan, bytes: Buffer) {
  const checksum = sha256(bytes);
  const created = Date.now();
  const key = `previews/${pr}/${created}/${checksum}.mp4`;
  await upload(client, buckets.previews, key, bytes, checksum);
  return { ...identity, key, sha256: checksum, created };
}

export function permanentKey(entry: Cut) {
  return `${entry.id}/${entry.sha256}.mp4`;
}

// A later PR may change just the post instructions on an approved video.
export const archivedKey = (id: string, inputs: string) => 'approved/' + id + '/' + inputs + '.json';
export async function archivedVideo(client: S3Client, identity: ReturnType<typeof identify>) {
  let entry: Cut;
  try {
    entry = cut.parse(
      JSON.parse((await readObject(client, buckets.state, archivedKey(identity.id, identity.inputs))).toString('utf8')),
    );
  } catch (error) {
    if (hasStatus(error, 404)) {
      return;
    }
    throw error;
  }
  if (entry.id !== identity.id || entry.inputs !== identity.inputs) {
    throw new Error('Mismatched archive index');
  }
  const response = await fetch(approvedOrigin + '/' + permanentKey(entry), {
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status === 404) {
    return;
  }
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_VIDEO_BYTES) {
    throw new Error('Unable to retrieve approved cut');
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  verifyBytes(bytes, entry.sha256);
  return bytes;
}

export async function promote(client: S3Client, receipt: Review, index: number) {
  const entry = receipt.cuts[index];
  const checkpoint = `promotions/${receipt.pr}/${receipt.head}/${reviewDigest(receipt)}/${entry.id}.json`;
  const url = await ensureApproved(client, entry, checkpoint);
  await putOnce(
    client,
    buckets.state,
    archivedKey(entry.id, entry.inputs),
    Buffer.from(JSON.stringify(entry)),
    'application/json',
  );
  // Only the public output digest is exposed to the credential-free planner.
  await putOnce(
    client,
    buckets.approved,
    archiveHintKey(entry),
    Buffer.from(entry.sha256),
    'text/plain',
    'public, max-age=300',
  );
  return url;
}

async function ensureApproved(client: S3Client, entry: Cut, checkpoint: string) {
  const key = permanentKey(entry);
  // Another PR can archive identical bytes. Only a receipt for this exact
  // review authorizes a retry after its own preview has disappeared.
  const proof = Buffer.from(JSON.stringify({ key }));
  let saved: Buffer | undefined;
  try {
    saved = await readObject(client, buckets.state, checkpoint);
  } catch (error) {
    if (!hasStatus(error, 404)) {
      throw error;
    }
  }
  if (!saved) {
    if (Date.now() - entry.created >= 30 * day) {
      throw new Error('Preview expired. Refresh it before promotion.');
    }
    const bytes = await readVideo(client, entry);
    await checkPlayback(previewOrigin + '/' + entry.key, bytes);
    const url = await upload(client, buckets.approved, key, bytes, entry.sha256);
    await putOnce(client, buckets.state, checkpoint, proof, 'application/json');
    if (!(await readObject(client, buckets.state, checkpoint)).equals(proof)) {
      throw new Error('Invalid promotion record');
    }
    return url;
  }
  if (!saved.equals(proof)) {
    throw new Error('Invalid promotion record');
  }
  const existing = await readObject(client, buckets.approved, key, MAX_VIDEO_BYTES);
  verifyBytes(existing, entry.sha256);
  const url = approvedOrigin + '/' + key;
  await checkPlayback(url, existing);
  return url;
}

function reviewDigest(receipt: Review) {
  // Renewal changes the temporary URL and clock, never the reviewed bytes.
  // An overlapping merge can safely read either version of the receipt.
  const { pr, head, cuts } = review.parse(receipt);
  const videos = cuts.map(({ id, inputs, instructions, instagram, sha256 }) => ({
    id,
    inputs,
    instructions,
    instagram,
    sha256,
  }));
  return sha256(JSON.stringify({ pr, head, videos }));
}

export function reviewStatus(receipt: Review) {
  return 'Previews verified · ' + reviewDigest(receipt);
}

export const reviewKey = (pr: number, head: string) => `reviews/${pr}/${head}.json`;

export async function readReview(client: S3Client, key: string) {
  try {
    return review.parse(JSON.parse((await readObject(client, buckets.state, key)).toString('utf8')));
  } catch (error) {
    if (hasStatus(error, 404)) {
      return;
    }
    throw error;
  }
}

export async function saveReview(client: S3Client, receipt: Review) {
  for (const key of [reviewKey(receipt.pr, receipt.head), reviewKey(receipt.pr, 'latest')]) {
    await client.send(
      new PutObjectCommand({
        Bucket: buckets.state,
        Key: key,
        Body: JSON.stringify(review.parse(receipt)),
        ContentType: 'application/json',
      }),
    );
  }
}

export const needsRenewal = (receipt: Review) => receipt.cuts.some((entry) => Date.now() - entry.created >= 25 * day);
