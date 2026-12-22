import { resolvePublicCard } from './public-card.ts';
import { type Share, uuidPattern, validAngle } from './match.ts';

const preview = 'https://api.boardsesh.com/v1/previews/kilter';
const boards = {
  1: {
    path: 'original/12x14-commercial/screw_bolt',
    label: 'Kilter Original',
  },
  8: {
    path: 'homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux',
    label: 'Kilter Homewall',
  },
} as const;

export type Card = { label: string; url: string; image?: string };

// Render catalogue strings as literal text. Reject control characters, links and mentions.
function safeText(s: unknown): s is string {
  return typeof s === 'string' && s.trim().length > 0 && s.length <= 100 && !/[\p{C}@/]|www\.|\w\.\w{2,}/iu.test(s);
}

export async function resolveShare(
  share: Share,
  request = fetch,
  options: { issueShortLink?: boolean } = {},
): Promise<Card | undefined> {
  if ('path' in share) {
    return resolvePublicCard(share.path, request);
  }
  const { uuid, angle, boardseshLayout } = share;
  if (
    typeof uuid !== 'string' ||
    !uuidPattern.test(uuid) ||
    uuid !== uuid.toLowerCase() ||
    !Number.isInteger(angle) ||
    !validAngle(String(angle))
  ) {
    return;
  }
  // Never forward the shared URL, Reddit text or identity.
  const query = new URLSearchParams({ uuid, angle: String(angle) });
  const shorten = options.issueShortLink === true && !boardseshLayout;
  const endpoint = preview + '?' + query;
  const read = () =>
    request(endpoint, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(shorten ? 2500 : 4500) });
  // Older deployments and a failing shortener can still serve the full link.
  // Do not retry a withheld preview or a rate limit.
  const issued = shorten
    ? await request(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000) }).catch(
        () => null,
      )
    : null;
  const useReadOnly = !issued || issued.status === 405 || (issued.status >= 500 && !issued.headers.has('retry-after'));
  const response = useReadOnly ? await read() : issued;
  if (response.status === 404) {
    return;
  }
  if (response.status !== 200) {
    throw new Error('Catalogue unavailable');
  }

  const row = (await response.json()) as Record<string, unknown> | null;
  if (
    !row ||
    row.uuid !== uuid ||
    row.angle !== angle ||
    (row.layoutId !== 1 && row.layoutId !== 8) ||
    (boardseshLayout !== undefined && boardseshLayout !== row.layoutId) ||
    !safeText(row.name) ||
    !safeText(row.setter) ||
    typeof row.title !== 'string' ||
    typeof row.description !== 'string' ||
    typeof row.url !== 'string' ||
    (row.image !== null && row.image !== `${preview}.jpg?${query}`)
  ) {
    return;
  }
  const board = boards[row.layoutId];
  // The partner API owns the slug. Only accept the expected board, angle and exact climb ID.
  const prefix = `https://www.boardsesh.com/kilter/${board.path}/${angle}/view/`;
  if (!row.url.startsWith(prefix) || !row.url.endsWith(uuid)) {
    return;
  }
  const slug = row.url.slice(prefix.length, -uuid.length);
  if (slug && !/^[a-z0-9_-]+-$/.test(slug)) {
    return;
  }
  const label = `${row.name} by ${row.setter} · ${board.label} · ${angle}°`;
  // A short URL is optional and can only replace the verified permalink in a portal reply.
  const shortUrl = shorten && response === issued ? row.shortUrl : undefined;
  const url =
    typeof shortUrl === 'string' && /^https:\/\/bse\.sh\/c\/[A-Za-z0-9]{8}$/.test(shortUrl) ? shortUrl : row.url;
  return row.image ? { label, url, image: row.image } : { label, url };
}
