import { boardIdentityVisibleCondition } from '@boardsesh/db/queries';
import { PlacePhotoTemporarilyUnavailableError } from './place-photo';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import sharp from 'sharp';
import { boardseshTicks, userBoards } from '@boardsesh/db/schema';
import { OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT } from '@boardsesh/board-render';
import { db } from '../../db/client';
import { canViewActivityIdentity, getResourcePrivacy } from '../privacy';
import { dailyCardTickSql } from '../../graphql/resolvers/shared/daily-card-visibility';
import { sprayTickVisibleSql } from '../../graphql/resolvers/shared/spray-tick-visibility';
import { runPhotoRead } from './card-read-limit';

export type DailyTarget = { kind: 'daily'; id: string } & (
  | { user: string; day: string }
  | { board: string; tick: string }
);

export function parseDaily(raw: string): DailyTarget | null {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const board = /^daily:board:([\w-]{1,100}):([\w-]{1,100})$/.exec(id);
  if (board) {
    return { kind: 'daily', id, board: board[1], tick: board[2] };
  }
  const day = /^daily:([\w-]{1,100}):(\d{4}-\d\d-\d\d)$/.exec(id);
  if (!day || day[1] === 'board' || day[2] < '0001-01-01') {
    return null;
  }
  const date = new Date(day[2]);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day[2]) {
    return null;
  }
  return { kind: 'daily', id, user: day[1], day: day[2] };
}

// Reuse the public feed's own tick predicate on the primary. A board-specific
// ID must also point at the exact public wall and its still-visible anchor.
async function listed(target: DailyTarget) {
  const ticks = alias(boardseshTicks, 't');
  const visible = and(dailyCardTickSql('t', null), sprayTickVisibleSql('t', null));
  if ('board' in target) {
    if ((await getResourcePrivacy('board', target.board))?.audience !== 'public') {
      return false;
    }
    const [anchor] = await db
      .select({ author: ticks.userId })
      .from(ticks)
      .innerJoin(userBoards, eq(ticks.boardId, userBoards.id))
      .where(
        and(
          eq(ticks.uuid, target.tick),
          eq(userBoards.uuid, target.board),
          boardIdentityVisibleCondition(ticks.boardId, null),
          visible,
        ),
      )
      .limit(1);
    return !!anchor && canViewActivityIdentity(anchor.author, null);
  }
  if (!(await canViewActivityIdentity(target.user, null))) {
    return false;
  }
  const [tick] = await db
    .select({ uuid: ticks.uuid })
    .from(ticks)
    .where(and(eq(ticks.userId, target.user), sql`${ticks.climbedAt}::date = ${target.day}::date`, visible))
    .limit(1);
  return !!tick;
}

// Daily groups alone still have a web renderer. No incoming URL, headers,
// authentication or redirects are forwarded. Recheck before returning bytes.
async function dailyJpeg(target: DailyTarget, reddit: boolean) {
  if (!(await listed(target))) {
    return null;
  }
  const png = await fetchDailyPng(target.id, reddit).catch(() => {
    throw new PlacePhotoTemporarilyUnavailableError();
  });
  if (!png) {
    return null;
  }
  const image = sharp(png, { limitInputPixels: OG_IMAGE_WIDTH * OG_IMAGE_HEIGHT });
  const meta = await image.metadata();
  if (
    meta.width !== OG_IMAGE_WIDTH ||
    meta.height !== OG_IMAGE_HEIGHT ||
    meta.format !== 'png' ||
    !(await listed(target))
  ) {
    return null;
  }
  return image.jpeg().toBuffer();
}

async function fetchDailyPng(id: string, reddit: boolean) {
  const query = new URLSearchParams({ sessionId: id });
  if (reddit) {
    query.set('surface', 'reddit');
  }
  const response = await fetch('https://www.boardsesh.com/api/og/session?' + query, {
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
    cache: 'no-store',
  });
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new PlacePhotoTemporarilyUnavailableError();
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return null;
  }
  const chunks: Buffer[] = [];
  try {
    if (response.status !== 200 || !/^image\/png(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      return null;
    }
    // A web instance still running the previous release would ignore the surface.
    if (reddit && response.headers.get('x-preview-surface') !== 'reddit') {
      return null;
    }
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.length;
      if (total > 3000000) {
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}

export async function readDailyCard(target: DailyTarget) {
  if (!(await listed(target))) {
    return null;
  }
  const name = 'Daily climbing session';
  const title = 'day' in target ? name + ' · ' + target.day : name;
  return {
    name,
    title,
    description: title + ' on Boardsesh',
    draw: (reddit = false) => runPhotoRead(() => dailyJpeg(target, reddit)),
  };
}
