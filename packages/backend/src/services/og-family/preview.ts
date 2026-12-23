import { parseSharePath, SHORT_LINK_HOST } from '@boardsesh/play-view/short-links';
import { resolvePublicShare } from '../public-share-links';
import { getResourcePrivacy } from '../privacy';
import { readDailyCard } from './preview-daily';
import { getPublicShareTarget } from '../public-share-target';

import {
  buildOgFamilyByteKey,
  ensureBoardRendererAvailable,
  renderOgFamilyArt,
  RenderQueueSaturatedError,
} from '../board-render';
import {
  loadSessionJoinCard,
  loadPlaylistCard,
  loadProfileCard,
  loadSessionRecapCard,
  loadSetterCard,
} from './load-cards';
import { loadBoardPlaceCard, loadGymPlaceCard } from './load-place-cards';
import { loadProfileRecapCard } from './load-profile-recap';
import { OgFamilyNotFoundError } from './run-document';
import { type PreviewTarget } from './preview-path';
import { readClimbCard } from './preview-climb';

import type { LoadedOgFamilyCard } from './card-model';

const font = process.env.OG_CARD_FONT_FAMILY?.trim() || 'Noto Sans';
type Card = { name: string; title: string; description: string; draw: (reddit?: boolean) => Promise<Buffer | null> };

// Reuse the exact anonymous gates and byte keys used by /og. Only content
// drawn on the public card may appear in the response.
function family(surface: string, card: LoadedOgFamilyCard | null, publicName?: string): Card | null {
  if (!card) {
    return null;
  }
  const { content, art, photo, digest } = card;
  const line = (row: typeof content.hero | (typeof content.rows)[number]) =>
    row.runs
      .map((run) => run.text)
      .join('')
      .trim();
  const hero = line(content.hero);
  const name = publicName || content.identity?.name || hero || content.pill?.text || 'Boardsesh';
  const title = [...new Set([name, hero].filter(Boolean))].join(' · ');
  const description =
    [content.eyebrow && line(content.eyebrow), ...content.rows.map(line), content.dots?.label]
      .filter(Boolean)
      .join(' · ') || title;
  return {
    name,
    title,
    description,
    draw: async (reddit = false) => {
      if (art && !(await ensureBoardRendererAvailable())) {
        throw new RenderQueueSaturatedError();
      }
      const rendered = await renderOgFamilyArt({
        cacheKey: buildOgFamilyByteKey(surface, digest),
        art,
        photo,
        reddit,
        content: reddit ? { ...content, rows: content.rows.filter((row) => !row.brandOnly) } : content,
      });
      return rendered.buffer;
    },
  };
}

async function load(
  target: Exclude<PreviewTarget, { kind: 'short' | 'join' | 'daily' }>,
  playlistName?: string,
): Promise<Card | null> {
  switch (target.kind) {
    case 'profile-recap':
      return family('profile-recap', await loadProfileRecapCard(target.request, font));
    case 'climb':
    case 'spray':
      return readClimbCard(target, font);
    case 'session':
      return family('session-recap', await loadSessionRecapCard(target.id, font));
    case 'playlist':
      return family('playlist', await loadPlaylistCard(target.id, font), playlistName);
    case 'setter':
      return family('setter', await loadSetterCard(target.id, font));
    case 'profile':
      return family('profile', await loadProfileCard(target.id, font));
    case 'gym':
      return family('place-gym', await loadGymPlaceCard(target.slug, font));
    case 'board':
      return family('place-board', await loadBoardPlaceCard(target.slug, font));
  }
}

async function loadListed(target: PreviewTarget): Promise<Card | null> {
  if (target.kind === 'short') {
    // Resolve in storage, never by following a URL supplied in a post.
    const resolved = await resolvePublicShare(target.shortPath);
    const destination = resolved && parseSharePath(resolved.path);
    return destination ? loadListed(destination) : null;
  }
  if (target.kind === 'daily') {
    return readDailyCard(target);
  }
  if (target.kind === 'join') {
    // The session resolver allows link holders. Require the effective public
    // audience independently before loading either a live card or its recap.
    if ((await getResourcePrivacy('session', target.id))?.audience !== 'public') {
      return null;
    }
    const invite = await loadSessionJoinCard(target.id, font);
    if (invite) {
      return family('session-join', invite);
    }
    target = { kind: 'session', id: target.id };
  }
  // Require the same public listing as issuance of a public short code, on
  // every JSON and JPEG read. Link-only access never qualifies. A recap
  // additionally needs a public profile and an unsigned, anonymous card.
  if (target.kind === 'profile-recap' && target.request.signedByOwner) {
    return null;
  }
  const listed = await getPublicShareTarget(
    target.kind === 'profile-recap' ? { kind: 'profile', id: target.request.userId } : target,
  );
  if (!listed) {
    return null;
  }
  return load(target.kind === 'profile-recap' ? target : listed.target, listed.playlistName);
}

export async function readSharePreview(target: PreviewTarget, path: string, images: boolean) {
  try {
    const card = await loadListed(target);
    if (!card) {
      return null;
    }
    const { name, title, description, draw } = card;
    return {
      preview: {
        name,
        title,
        description,
        url:
          target.kind === 'short'
            ? 'https://' + SHORT_LINK_HOST + target.shortPath
            : 'https://www.boardsesh.com' + path,
        image: images ? 'https://api.boardsesh.com/v1/previews/share.jpg?' + new URLSearchParams({ path }) : null,
      },
      draw: images ? draw : null,
    };
  } catch (error) {
    if (error instanceof OgFamilyNotFoundError) {
      return null;
    }
    throw error;
  }
}
