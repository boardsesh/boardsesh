import React from 'react';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { ResolvedBoard } from '@/app/lib/board-slug-utils';
import SprayWallFrontDoor from '@/app/components/spray-wall/spray-wall-front-door';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { createBoardContentPageMetadata } from '@/app/lib/seo/metadata';
import {
  readWallCapability,
  resolveSprayWallAccess,
  resolveSprayWallVisibility,
} from '@/app/lib/spray/spray-visibility';
import { buildOgContentVersion, buildOgFamilyImageUrl } from '@/app/lib/seo/og-family';
import { buildNativeBoardListUrl } from '@/app/lib/native-app-link';
import {
  fetchSprayWallArtChoice,
  fetchSprayWallPageData,
  resolveSprayArtUrl,
  resolveSprayPhotoUrl,
} from '@/app/lib/spray/spray-wall-render-data.server';

/**
 * Redeeming a wall's share link on the web.
 *
 * `buildSprayWallShareUrl` (`packages/mobile/src/lib/spray/spray-share.ts`) sends
 * people here: `/b/{slug}/{angle}/list` for a public wall, and the same URL with
 * `?wall=<uuid>` when the wall is unlisted. Universal Links route it into the app
 * when the app is installed; this is what a browser gets.
 *
 * **`?wall=` is a capability, and it is checked as one.** The uuid has to be THIS
 * wall's uuid — the one the slug already resolved to — for exactly the reason
 * SW-14 pairs `sprayWallUuid` against the request's layout on a climb write:
 * without the pairing, one leaked uuid would open every wall in the sequence. A
 * mismatch is the same 404 as no param at all, so the response is never an oracle
 * for which slugs are unlisted walls.
 *
 * | The wall is | No `?wall=` | `?wall=` matches | `?wall=` is wrong |
 * | --- | --- | --- | --- |
 * | public | renders | renders | 404 |
 * | unlisted | 404 | renders | 404 |
 * | private | 404 | 404 | 404 |
 *
 * The rule itself is `resolveSprayWallAccess` in `@/app/lib/spray/spray-visibility`,
 * shared with the climb page. Before it runs, the page passes the param to
 * `resolveBoardBySlug` as `wallUuid`: the backend refuses an anonymous caller an
 * unlisted wall's row on the slug alone, because a slug is derived from the
 * wall's name and so is a guess.
 *
 * A public wall needs no capability and its share link carries none, which is why
 * it renders on the clean URL. A private wall refuses everyone, its owner
 * included: the app is where an owner reads their own wall, and www puts a shared
 * `s-maxage` on these paths with no session split.
 *
 * The page is always `noindex, follow` and emits no canonical. The URL that
 * matters for an unlisted wall carries a capability, and a canonical naming the
 * bare path would invite a crawler to a URL that answers 404 — so there is no
 * clean twin to point at, and the sitemap names none of this either (the boards
 * shard is catalogue-only).
 */

/**
 * `generateMetadata` for the spray branch of `/b/{slug}/{angle}/list`.
 *
 * A refused request gets the list page's generic fallback, not the wall's name:
 * the title must say nothing the page body would refuse to show.
 */
export async function buildSprayWallListMetadata(
  board: ResolvedBoard,
  wallParam: string | string[] | undefined,
): Promise<Metadata> {
  const { t, locale } = await getServerTranslation('climbs');

  if (resolveSprayWallAccess(board, wallParam) === 'refuse') {
    return createBoardContentPageMetadata({
      title: t('metadata.list.fallbackTitle'),
      description: t('metadata.list.fallbackDescription'),
      locale,
      robots: { index: false, follow: true },
    });
  }

  const title = t('spray.wall.metadata.title', { wallName: board.name });
  const description = t('spray.wall.metadata.description', { wallName: board.name, angle: board.angle });
  // Always, for every wall. See the docblock above: the URL a shared wall is
  // read at carries a capability, so there is no clean twin to canonicalise to.
  const robots = { index: false, follow: true };

  // Only a public wall gets a card, and only when it has a public photo copy:
  // the backend draws that copy and 404s anything else. An unlisted wall keeps
  // the generic site card, so its capability never reaches an image URL and its
  // photo, which lives behind short-lived signatures, never reaches a preview.
  // The read is anonymous and the page body makes the same one.
  const wallData =
    resolveSprayWallVisibility(board) === 'public' ? await fetchSprayWallPageData(board.uuid).catch(() => null) : null;
  if (!wallData?.wall.publicPhotoUrl) {
    return createBoardContentPageMetadata({ title, description, locale, robots });
  }

  const imageUrl = buildOgFamilyImageUrl(
    'place',
    { kind: 'board', slug: board.slug },
    buildOgContentVersion(
      board.name,
      board.angle,
      wallData.versionNumber,
      wallData.wall.holdCount,
      wallData.wall.publicPhotoUrl,
    ),
  );
  return createBoardContentPageMetadata({
    title,
    description,
    ogTitle: t('spray.wall.metadata.ogTitle', { wallName: board.name }),
    ogDescription: t('spray.wall.metadata.ogDescription', {
      angle: board.angle,
      count: wallData.wall.holdCount,
    }),
    locale,
    robots,
    ...(imageUrl ? { imagePath: imageUrl } : {}),
  });
}

/** The page body for the spray branch. Throws Next's 404 for anything refused. */
export default async function SprayWallListPage({
  board,
  wallParam,
}: {
  board: ResolvedBoard;
  wallParam: string | string[] | undefined;
}) {
  if (resolveSprayWallAccess(board, wallParam) === 'refuse') {
    notFound();
  }

  const wallData = await fetchSprayWallPageData(board.uuid);
  // Null here is a wall the backend will not hand over — soft-deleted, or with
  // nothing published yet. Same answer as a refused capability.
  if (!wallData) {
    notFound();
  }
  const art = await fetchSprayWallArtChoice(board.uuid, wallData.versionNumber);

  return (
    <SprayWallFrontDoor
      wallData={wallData}
      photoUrl={resolveSprayPhotoUrl(wallData, board.isPublic)}
      art={art}
      artUrl={resolveSprayArtUrl(wallData.wall.uuid, art)}
      angle={board.angle}
      // The capability rides along when the page was opened with one; the check
      // above has already matched it to this wall.
      appLink={buildNativeBoardListUrl(board.slug, board.angle, readWallCapability(wallParam))}
    />
  );
}
