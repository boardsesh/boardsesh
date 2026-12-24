import { KilterApiError } from '../api/errors';
import { buildLayoutResolver } from './layout-resolver';
import { pullKilterReference, type KilterReferencePull } from './reference-pull';

/**
 * Both catalogue ingestion and weekly stats repair read the same per-layout
 * REST arrays. An account-scoped snapshot may omit known layouts. Keep
 * pulling those endpoints unless explicitly unlisted, and withhold the
 * incomplete reference from location reconciliation.
 */
export async function loadCatalogLayouts(args: {
  db: Parameters<typeof buildLayoutResolver>[0];
  accessToken: string;
  log: (message: string) => void;
  signal?: AbortSignal;
  reference?: KilterReferencePull;
  layoutUuids?: string[];
}) {
  const { accessToken, log, signal } = args;
  const reference =
    args.reference ?? (await pullKilterReference({ accessToken, log, signal, allowMissingLayouts: true }));
  const resolver = await buildLayoutResolver(args.db);
  signal?.throwIfAborted();
  const wanted = args.layoutUuids ? new Set(args.layoutUuids) : null;
  const byBoardLayout = new Map<number, string[]>();
  // Even a scoped pull needs the other layouts for mis-tagged climbs.
  const allLayoutIds = new Set<number>();
  let layoutsUnmapped = 0;

  function include(layoutUuid: string, layoutId: number | null) {
    if (layoutId !== null) {
      allLayoutIds.add(layoutId);
    }
    if (wanted && !wanted.has(layoutUuid)) {
      return;
    }
    if (layoutId === null) {
      layoutsUnmapped += 1;
      return;
    }
    const group = byBoardLayout.get(layoutId) ?? [];
    group.push(layoutUuid);
    byBoardLayout.set(layoutId, group);
  }

  const received = new Set<string>();
  for (const layout of reference.productLayouts) {
    received.add(layout.productLayoutUuid);
    if (layout.isListed) {
      include(layout.productLayoutUuid, resolver.resolve(layout.productLayoutUuid, layout.productName));
    }
  }
  let restored = 0;
  for (const [layoutUuid, layoutId] of resolver.persistedLayouts) {
    if (!received.has(layoutUuid)) {
      include(layoutUuid, layoutId);
      restored++;
    }
  }
  if (restored > 0) {
    log(
      `[kilter-catalog] incomplete product_layouts snapshot; using ${restored} stored layout aliases, skipping locations`,
    );
  }
  const missingLayouts = received.size === 0 || restored > 0;
  if (byBoardLayout.size === 0 && (missingLayouts || !wanted)) {
    throw new KilterApiError('powersync', 'No mapped Kilter layouts available for catalog sync');
  }
  // Aliases identify REST endpoints but cannot supply the edges used to size
  // physical walls. Preserve existing location records until edges return.
  return {
    byBoardLayout,
    allLayoutIds,
    layoutsUnmapped,
    resolver,
    reference: missingLayouts ? null : reference,
    /** Every layout row Kilter sent, listed or not, even when the snapshot is incomplete. */
    receivedLayouts: reference.productLayouts,
  };
}

export type CatalogLayouts = Awaited<ReturnType<typeof loadCatalogLayouts>>;
