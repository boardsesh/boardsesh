import { getPublicShareTarget } from '../public-share-target';

import {
  buildOgFamilyByteKey,
  ensureBoardRendererAvailable,
  renderOgFamilyArt,
  RenderQueueSaturatedError,
} from '../board-render';
import { loadPlaylistCard, loadProfileCard, loadSessionRecapCard, loadSetterCard } from './load-cards';
import { loadBoardPlaceCard, loadGymPlaceCard } from './load-place-cards';
import { loadProfileRecapCard } from './load-profile-recap';
import { OgFamilyNotFoundError } from './run-document';
import { type PreviewTarget } from './preview-path';
import { readClimbCard } from './preview-climb';

import type { LoadedOgFamilyCard } from './card-model';

const font = process.env.OG_CARD_FONT_FAMILY?.trim() || 'Noto Sans';
type Card = { name: string; title: string; description: string; draw: () => Promise<Buffer | null> };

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
    draw: async () => {
      if (art && !(await ensureBoardRendererAvailable())) {
        throw new RenderQueueSaturatedError();
      }
      const rendered = await renderOgFamilyArt({
        cacheKey: buildOgFamilyByteKey(surface, digest),
        art,
        photo,
        content,
      });
      return rendered.buffer;
    },
  };
}

async function load(target: PreviewTarget, playlistName?: string): Promise<Card | null> {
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

export async function readSharePreview(target: PreviewTarget, path: string, images: boolean) {
  try {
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
    const card = await load(target.kind === 'profile-recap' ? target : listed.target, listed.playlistName);
    if (!card) {
      return null;
    }
    const { name, title, description, draw } = card;
    return {
      preview: {
        name,
        title,
        description,
        url: 'https://www.boardsesh.com' + path,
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
