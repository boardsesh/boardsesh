import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { MutationCreateInstagramArtworkArgs } from '@boardsesh/shared-schema/generated';
import { getSessionShareScope } from '../../services/instagram-artwork/session';
import { artworkInputSchema } from '../../services/instagram-artwork/input';
import { loadArtworkModel } from '../../services/instagram-artwork/load';
import { renderInstagramArtwork } from '../../services/instagram-artwork/render';
import { runCardRead } from '../../services/og-family/card-read-limit';
import { applyRateLimit, requireAuthenticated, validateInput } from './shared/helpers';

export function sessionArtworkScope(
  session: { sessionId: string; sessionType: string },
  _: unknown,
  ctx: ConnectionContext,
) {
  if (!ctx.isAuthenticated || !ctx.userId || session.sessionType !== 'party') {
    return null;
  }
  return getSessionShareScope(session.sessionId, ctx.userId);
}

export async function createInstagramArtwork(
  _: unknown,
  { input }: MutationCreateInstagramArtworkArgs,
  ctx: ConnectionContext,
): Promise<string | null> {
  await applyRateLimit(ctx, 30, 'createInstagramArtwork');
  const request = validateInput(artworkInputSchema, input);
  if (request.kind === 'session' || request.kind === 'month' || request.kind === 'year') {
    requireAuthenticated(ctx);
  }
  const viewerId = ctx.isAuthenticated ? (ctx.userId ?? null) : null;
  const model = await runCardRead(() => loadArtworkModel(request, viewerId));
  if (!model) {
    return null;
  }

  // Inline private artwork. Never publish a URL or put the viewer's bytes in a shared cache.
  const png = await renderInstagramArtwork(model, request.style, request.branded);
  return `data:image/png;base64,${png.toString('base64')}`;
}
