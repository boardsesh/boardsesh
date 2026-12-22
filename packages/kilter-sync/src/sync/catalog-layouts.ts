import { KilterApiError } from '../api/errors';
import { buildLayoutResolver } from './layout-resolver';
import { pullKilterReference, type KilterReferencePull } from './reference-pull';

/**
 * Both catalogue ingestion and weekly stats repair read the same per-layout
 * REST arrays. PowerSync stopped including product_layouts in December 2026.
 * Only a complete snapshot with that table absent may use previous mappings.
 * A present table remains authoritative, including its unlisted rows.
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

  const missingLayouts = reference.productLayouts.length === 0;
  if (missingLayouts) {
    for (const [layoutUuid, layoutId] of resolver.persistedLayouts) {
      include(layoutUuid, layoutId);
    }
    log(
      `[kilter-catalog] no product_layouts in snapshot; using ${resolver.persistedLayouts.size} stored layout aliases`,
    );
  } else {
    for (const layout of reference.productLayouts) {
      if (layout.isListed) {
        include(layout.productLayoutUuid, resolver.resolve(layout.productLayoutUuid, layout.productName));
      }
    }
  }
  if (byBoardLayout.size === 0 && (missingLayouts || !wanted)) {
    throw new KilterApiError('powersync', 'No mapped Kilter layouts available for catalog sync');
  }
  // Aliases identify REST endpoints but cannot supply the edges used to size
  // physical walls. Preserve existing location records until edges return.
  return { byBoardLayout, allLayoutIds, layoutsUnmapped, resolver, reference: missingLayouts ? null : reference };
}
