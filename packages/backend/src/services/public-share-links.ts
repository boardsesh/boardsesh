import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { publicShareLinks } from '@boardsesh/db/schema';
import { parseSharePath, sharePrefix, SHORT_LINK_HOST, type ShareTarget } from '@boardsesh/play-view/short-links';
import { db } from '../db/client';
import { getPublicShareTarget } from './public-share-target';
import { recordShareAllocation } from './public-share-usage';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function newShareCode(): string {
  return Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

// Do not let a rename create another code or a recycled slug inherit a link.
// The public lookup repopulates the current slug from the stored UUID.
function stableTarget(target: ShareTarget): ShareTarget {
  switch (target.kind) {
    case 'spray':
    case 'board':
    case 'gym':
      return { ...target, slug: '' };
    default:
      return target;
  }
}

async function existingCode(target: ShareTarget): Promise<string | undefined> {
  const [row] = await db
    .select({ code: publicShareLinks.code })
    .from(publicShareLinks)
    .where(eq(publicShareLinks.target, target))
    .limit(1);
  return row?.code;
}

async function findOrCreateCode(target: ShareTarget): Promise<string> {
  const previous = await existingCode(target);
  if (previous) {
    recordShareAllocation('reused');
    return previous;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newShareCode();
    const [created] = await db
      .insert(publicShareLinks)
      .values({ code, target })
      .onConflictDoNothing()
      .returning({ code: publicShareLinks.code });
    if (created) {
      recordShareAllocation('created');
      return created.code;
    }

    // A concurrent share of this target wins. An unrelated code collision
    // gets another draw. Never update the destination of an existing code.
    const winner = await existingCode(target);
    if (winner) {
      recordShareAllocation('reused');
      return winner;
    }
  }
  throw new Error('Unable to allocate a share code');
}

export async function issuePublicShare(target: ShareTarget): Promise<string | null> {
  const destination = await getPublicShareTarget(target);
  if (!destination || !parseSharePath(destination.path)) {
    return null;
  }
  const code = await findOrCreateCode(stableTarget(destination.target));
  return `https://${SHORT_LINK_HOST}/${sharePrefix(target)}/${code}`;
}

export async function resolvePublicShare(shortPath: string): Promise<{ path: string; gymUuid?: string } | null> {
  const [, prefix, code] = shortPath.split('/');
  const [row] = await db
    .select({ target: publicShareLinks.target })
    .from(publicShareLinks)
    .where(eq(publicShareLinks.code, code))
    .limit(1);
  // The only writer above persists typed identifiers, never client JSON or a URL.
  const target = row?.target as ShareTarget | undefined;
  if (!target || sharePrefix(target) !== prefix) {
    return null;
  }
  const destination = await getPublicShareTarget(target);
  if (!destination || !parseSharePath(destination.path)) {
    return null;
  }
  return {
    path: destination.path,
    ...(destination.target.kind === 'gym' && { gymUuid: destination.target.placeUuid }),
  };
}
