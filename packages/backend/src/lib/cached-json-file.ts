import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { constants as zlibConstants, gzip } from 'node:zlib';
import { logger } from '../utils/logger';
import { singleFlight } from '../utils/single-flight';

const gzipAsync = promisify(gzip);

/** A public JSON file this process built, in both codings and with its validators. */
export type EncodedJsonFile = {
  json: Buffer;
  gzip: Buffer;
  /**
   * Weak validators, one per content coding, hashed from the content without
   * `generatedAt`: every replica and every restart names unchanged content the
   * same way, while the bytes differ in that one field, hence weak.
   */
  etag: string;
  gzipEtag: string;
  /** Shared caches may keep it. False for an answer that is only good for now. */
  shareable: boolean;
  expiresAt: number;
  /** Hash of the content without `generatedAt`. The ETags come from it, and an unchanged rebuild keeps its bytes. */
  contentHash: string;
  generatedAt: string;
};

type BuiltContent = {
  /** What the file says, with `generatedAt` empty. */
  content: object & { generatedAt: string };
  shareable: boolean;
  ttlMs: number;
  /** Counts for the log line. */
  logged: Record<string, number>;
};

/**
 * One JSON file, rebuilt at most once per TTL. Callers during a rebuild share
 * it, and a failed build is not kept, so the next request tries again.
 */
export function createCachedJsonFile(options: { name: string; logLabel: string; build: () => Promise<BuiltContent> }) {
  let current: EncodedJsonFile | null = null;

  async function encode(): Promise<EncodedJsonFile> {
    const startedAt = Date.now();
    const { content, shareable, ttlMs, logged } = await options.build();
    const contentHash = createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 32);

    // Same content as last time: keep its bytes and generatedAt, and skip the gzip.
    const previous = current;
    if (previous && previous.contentHash === contentHash) {
      return { ...previous, shareable, expiresAt: Date.now() + ttlMs };
    }

    const generatedAt = new Date().toISOString();
    const json = Buffer.from(JSON.stringify({ ...content, generatedAt }));
    const compressed = await gzipAsync(json, { level: zlibConstants.Z_BEST_COMPRESSION });
    logger.info(`[${options.logLabel}] built`, {
      ...logged,
      bytes: json.length,
      gzipBytes: compressed.length,
      shareable,
      durationMs: Date.now() - startedAt,
    });
    return {
      json,
      gzip: compressed,
      etag: `W/"${contentHash}"`,
      gzipEtag: `W/"${contentHash}-gz"`,
      shareable,
      expiresAt: Date.now() + ttlMs,
      contentHash,
      generatedAt,
    };
  }

  return {
    async get(): Promise<EncodedJsonFile> {
      if (current && current.expiresAt > Date.now()) {
        return current;
      }
      return singleFlight(options.name, async () => {
        current = await encode();
        return current;
      });
    },
    resetForTests(): void {
      current = null;
    },
  };
}
