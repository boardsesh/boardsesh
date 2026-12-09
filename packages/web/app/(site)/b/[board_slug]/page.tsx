import React from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { GymQrSearchParams } from '@boardsesh/analytics';
import { resolveBoardBySlug } from '@/app/lib/board-slug-utils';
import { getServerAuthToken } from '@/app/lib/auth/server-auth';
import { BOARD_INVITE_PARAM, readBoardInviteToken } from '@/app/lib/board-invite';
import { previewBoardInvite } from '@/app/lib/board-invite.server';
import { gymQrAttributionQuery } from '@/app/lib/gym-attribution';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { getLocale } from '@/app/lib/i18n/get-locale';
import { localeHref } from '@/app/lib/i18n/locale-href';
import { createNoIndexMetadata } from '@/app/lib/seo/metadata';
import { getStoreButtonLabels } from '@/app/lib/store-button-labels.server';
import { WALL_CAPABILITY_PARAM, readWallCapability } from '@/app/lib/spray/spray-visibility';
import BoardInviteSignIn from '@/app/b/[board_slug]/board-invite-sign-in';
import BoardInviteJoin from '@/app/b/[board_slug]/board-invite-join';
import I18nProvider from '@/app/components/providers/i18n-provider';

type BoardSlugPageParams = {
  board_slug: string;
};

type BoardSlugPageProps = {
  params: Promise<BoardSlugPageParams>;
  searchParams: Promise<
    GymQrSearchParams & {
      [WALL_CAPABILITY_PARAM]?: string | string[];
      [BOARD_INVITE_PARAM]?: string | string[];
    }
  >;
};

/**
 * Only the share-link sign-in renders here; every other request redirects. That
 * page is never indexed and names no board in its title: its URL carries a
 * capability, and the title outlives the visit in history and tabs.
 */
export async function generateMetadata(props: BoardSlugPageProps): Promise<Metadata> {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  if (searchParams[BOARD_INVITE_PARAM] === undefined) {
    return {};
  }
  const { t, locale } = await getServerTranslation('boards');
  return {
    ...createNoIndexMetadata({
      title: t('boardShareLink.metadataTitle'),
      description: t('boardShareLink.body'),
      path: `/b/${encodeURIComponent(params.board_slug)}`,
      locale,
    }),
    // The URL holds the token; nothing this page loads may send it on.
    referrer: 'no-referrer',
  };
}

/**
 * A home board's share link (`?invite=`), before the ordinary hop below.
 *
 * Signed in, the visitor sees a Join confirmation. A GET only previews the
 * board name; the explicit server action grants access and drops the token
 * from the redirect URL. Signed out, the page names the board and offers a sign-in
 * that comes back to this exact URL. A link that opens nothing (reset, unknown,
 * a board made Public or Only me since) falls through to the plain link, which
 * renders or 404s on the board's own rules.
 *
 * Returns the sign-in page to render, or `null` to continue. Throws Next's
 * redirect only on the ordinary no-invite path.
 */
async function handleBoardInvite(boardSlug: string, inviteToken: string): Promise<React.ReactElement | null> {
  const authToken = await getServerAuthToken();
  const preview = await previewBoardInvite(inviteToken);
  if (!preview) {
    return null;
  }
  if (authToken) {
    // Store labels are translated here so the client gets three strings, not
    // the whole `marketing` namespace.
    const [locale, storeLabels] = await Promise.all([getLocale(), getStoreButtonLabels()]);
    return (
      <I18nProvider locale={locale} namespaces={['boards']}>
        <BoardInviteJoin boardName={preview.name} inviteToken={inviteToken} storeLabels={storeLabels} />
      </I18nProvider>
    );
  }
  // Back in the visitor's language after sign-in: `/es/b/...` stays Spanish.
  const returnPath = localeHref(
    `/b/${encodeURIComponent(boardSlug)}?${BOARD_INVITE_PARAM}=${inviteToken}`,
    await getLocale(),
  );
  return <BoardInviteSignIn boardName={preview.name} returnPath={returnPath} />;
}

/**
 * The share-link capability, re-emitted onto the redirect target.
 *
 * `buildSprayWallShareUrl` produces `/b/{slug}?wall=<uuid>` for an unlisted wall
 * when it has no angle to name, and this hop is the only thing between that link
 * and the page that redeems it — drop the param here and the link lands on a 404.
 * Re-emitted rather than forwarded wholesale, for the same reason the QR
 * attribution is: only the one param we understand rides through.
 */
function wallCapabilityQuery(wallUuid: string | undefined): string {
  if (!wallUuid) {
    return '';
  }
  return `${WALL_CAPABILITY_PARAM}=${encodeURIComponent(wallUuid)}`;
}

/**
 * Redirect /b/[slug] → /b/[slug]/{board.angle}/list
 * When no angle is specified in the URL, use the board's configured default angle.
 *
 * The target used to be a bare template string, which dropped the entire query
 * — including the `?src=qr&medium=kiosk` a scanned kiosk code carries, so a
 * kiosk scan reached the board list with no trace of where it came from.
 * `gymQrAttributionQuery` re-emits only `src` and `medium`, and only after the
 * contract's parser has accepted both, so nothing else a crafted link carries
 * rides through the hop. It returns `''` for an ordinary visit, so the clean
 * URL stays clean.
 *
 * The slug is percent-encoded for the same reason `gymQrUrl` encodes it: now
 * that a query rides behind the slug, a `#` in one would open a fragment and
 * swallow the params. Board slugs are generated, so this is a guard rather than
 * a fix — but the printed URL and the redirect that carries it must agree.
 *
 * This redirect must stay a 307 (temporary), even for the clean, no-attribution
 * case: the target embeds `board.angle`, a live DB field any board editor can
 * change via the `updateBoard` mutation (see `isAngleAdjustable` in
 * `packages/backend/src/graphql/resolvers/social/boards.ts`). A 308 is cached
 * by browsers indefinitely — Server Components can't attach cache-control
 * headers to `permanentRedirect` — so a visitor who followed a permanent
 * redirect before a gym re-angled its board would be pinned to a stale
 * `/b/{slug}/<old-angle>/list` forever. This hop is ~1 request/day in prod, so
 * the crawl-cost win from caching it isn't worth that risk. (Considered and
 * rejected in QA review on #4667.)
 */
export default async function BoardSlugPage(props: BoardSlugPageProps) {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  const inviteToken = readBoardInviteToken(searchParams[BOARD_INVITE_PARAM]);
  if (inviteToken) {
    const signIn = await handleBoardInvite(params.board_slug, inviteToken);
    if (signIn) {
      return signIn;
    }
  }
  // A single `?wall=` only, the same reading the page that redeems it applies. It
  // also has to reach the lookup: an unlisted wall has no row for an anonymous
  // caller on the slug alone, so without it this hop would 404 the share link.
  const wallUuid = readWallCapability(searchParams[WALL_CAPABILITY_PARAM]);
  const board = await resolveBoardBySlug(params.board_slug, wallUuid);

  if (!board) {
    return notFound();
  }

  const listPath = `/b/${encodeURIComponent(board.slug)}/${board.angle}/list`;
  // Both re-emitters produce at most one `?`-prefixed group, so they are merged
  // rather than concatenated.
  const query = [gymQrAttributionQuery(searchParams).replace(/^\?/, ''), wallCapabilityQuery(wallUuid)]
    .filter((part) => part.length > 0)
    .join('&');
  redirect(query ? `${listPath}?${query}` : listPath);
}
