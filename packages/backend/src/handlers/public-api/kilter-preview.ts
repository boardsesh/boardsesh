import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { KILTER_PREVIEWS_PER_ADDRESS, KilterPreviewQuerySchema } from '@boardsesh/public-api';
import type { PartnerOAuthMode } from '../../auth/partner/mode';
import { readKilterPreview } from '../../services/public-api/kilter-preview';
import {
  PARTNER_RENDER_RETRY_AFTER_SECONDS,
  PartnerRenderQueueSaturatedError,
  renderPartnerImage,
} from '../../services/partner-render';
import { recordPartnerBusyRefusal } from '../../services/partner-busy-refusals';
import { recordPublicApiRequest } from '../../services/public-api-usage';
import { getPartnerLimitIdentity, apiLaneGroup } from '../../utils/client-ip';
import { logger } from '../../utils/logger';
import {
  RateLimitLedger,
  PartnerRateLimited,
  consumePerAddress,
  partnerRateLimitedHeaders,
} from '../partner-rate-limits';
import type { PartnerRuntime } from './router';
import { type ApiOutcome, errorOutcome, unavailable, serverError } from './outcome';

type Options = {
  mode: PartnerOAuthMode;
  loadRuntimeForRequest: () => Promise<PartnerRuntime | null>;
  climbImagesEnabled: () => Promise<boolean>;
};

const path = '/v1/previews/kilter';

/** Resolve the ID again for each image. Hidden climbs must stop resolving even on render cache hits. */
export async function handleKilterPreview(
  req: IncomingMessage,
  res: ServerResponse,
  options: Options,
): Promise<boolean> {
  if (req.method !== 'GET') {
    return false;
  }
  const target = req.url ?? '';
  const [pathname] = target.split('?', 1);
  const image = pathname === path + '.jpg';
  if (!image && pathname !== path) {
    return false;
  }

  const started = performance.now();
  const requestId = 'req_' + randomBytes(12).toString('base64url');
  const ledger = new RateLimitLedger();
  const hasBody = !!req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0;
  const missing = () => errorOutcome(404, 'not_found', 'Preview unavailable.', requestId);

  async function resolve(): Promise<ApiOutcome | Buffer> {
    if (options.mode === 'hold') {
      return unavailable(requestId, { retryAfterSeconds: 60 });
    }
    const query = new URLSearchParams(target.slice(pathname.length));
    const parsed = KilterPreviewQuerySchema.safeParse(Object.fromEntries(query));
    if (hasBody || query.size !== 2 || !parsed.success) {
      return errorOutcome(400, 'invalid_request', 'Supply one Kilter uuid and one angle.', requestId);
    }
    const identity = getPartnerLimitIdentity(req);
    await consumePerAddress(ledger, identity, 'api-kilter-preview', KILTER_PREVIEWS_PER_ADDRESS);
    const images = await options.climbImagesEnabled();
    if (image && !images) {
      return missing();
    }
    const runtime = await options.loadRuntimeForRequest();
    if (!runtime) {
      return unavailable(requestId);
    }
    const permit = await runtime.admission.acquire('api', apiLaneGroup(identity.key), identity.sharedEgress);
    if (!permit) {
      recordPartnerBusyRefusal('api', 'admission_queue');
      return unavailable(requestId);
    }
    let result;
    try {
      result = await readKilterPreview(runtime.database, parsed.data.uuid, Number(parsed.data.angle), images);
    } catch (error) {
      if (runtime.api.isDatabaseBusy(error)) {
        return unavailable(requestId);
      }
      throw error;
    } finally {
      permit.release();
    }
    if (!result) {
      return missing();
    }
    if (!image) {
      return { status: 200, body: result.preview };
    }
    if (!result.render) {
      return missing();
    }
    const rendered = await renderPartnerImage(result.render);
    return rendered.image.bytes;
  }

  let outcome: ApiOutcome | Buffer;
  try {
    outcome = await resolve();
  } catch (error) {
    if (error instanceof PartnerRateLimited) {
      outcome = errorOutcome(429, 'rate_limited', 'Too many requests. Wait for Retry-After.', requestId, {
        headers: partnerRateLimitedHeaders(error),
      });
    } else if (error instanceof PartnerRenderQueueSaturatedError) {
      outcome = unavailable(requestId, { retryAfterSeconds: PARTNER_RENDER_RETRY_AFTER_SECONDS });
    } else {
      logger.error('Kilter preview failed', { requestId, errorName: error instanceof Error ? error.name : 'unknown' });
      outcome = serverError(requestId);
    }
  }
  const result = outcome;
  const jpeg = Buffer.isBuffer(result);
  const status = jpeg ? 200 : result.status;
  const bytes = jpeg ? result : Buffer.from(JSON.stringify(result.body));
  res.writeHead(status, {
    'boardsesh-request-id': requestId,
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Boardsesh-Request-Id, Retry-After',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-type': jpeg ? 'image/jpeg' : 'application/json; charset=utf-8',
    'content-length': bytes.length,
    ...(hasBody ? { connection: 'close' } : {}),
    ...ledger.headers(),
    ...(!jpeg && result.headers),
  });
  res.end(bytes);
  recordPublicApiRequest(undefined, 'api', status, performance.now() - started);
  return true;
}
