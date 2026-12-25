import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type {
  BetaLinkDecision,
  BetaLinkReportReason,
  BetaLinkReviewItem,
  BetaLinkReviewPage,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { betaLinkReportMutations, betaLinkReportQueries } from '../../graphql/resolvers/beta-link-reports';
import { betaLinkQueries } from '../../graphql/resolvers/beta-videos/queries';
import { socialNotificationQueries } from '../../graphql/resolvers/social/notifications';
import { climbVideoWorld, signedOut, viewer } from './climb-video-world';

/** A long TikTok address: adding one asks nobody on the internet anything. */
export const VIDEO = 'tiktok:7312345678901234567';
export const LINK = 'https://www.tiktok.com/@climber/video/7312345678901234567';
/** The same video, as another app writes it. */
export const OTHER_SPELLING = 'https://m.tiktok.com/@climber/video/7312345678901234567?_r=1&_t=8abc';

type Climb = { boardName: string; climbUuid: string };
type Link = Partial<typeof schema.boardBetaLinks.$inferInsert>;
type Page = { limit?: number; cursor?: string | null };
type Report = { on?: Climb; link?: string; reason?: BetaLinkReportReason; note?: string };
type Answer = { on?: Climb; link?: string; decision?: BetaLinkDecision; reason?: BetaLinkReportReason };

const isOn = (climb: Climb) => (row: { boardType: string; climbUuid: string }) =>
  row.boardType === climb.boardName && row.climbUuid === climb.climbUuid;

/**
 * The people of `climbVideoWorld` with a link that `owner` added to a climb, an admin, and
 * one call for each thing people can do about the link.
 */
export async function betaLinkReportWorld() {
  await db.delete(schema.betaLinkReports);
  await db.delete(schema.betaLinkRemovals);
  await db.delete(schema.boardBetaLinks);
  const world = await climbVideoWorld();
  const { owner } = world.people;
  const on: Climb = await world.addClimb();
  await addLink();

  async function addPerson(name = 'anybody') {
    const id: string = randomUUID();
    await db.insert(schema.users).values({ id, name, email: id + '@example.test' });
    return id;
  }
  async function addAdmin(boardType: string | null = null) {
    const userId = await addPerson('admin');
    await db.insert(schema.communityRoles).values({ userId, role: 'admin', boardType });
    return userId;
  }
  /** As `attachBetaLink` leaves it, with a picture, or reading it would ask the internet for one. */
  async function addLink({ boardName, climbUuid }: Climb = on, change: Link = {}) {
    await db.insert(schema.boardBetaLinks).values({
      boardType: boardName,
      climbUuid,
      link: LINK,
      videoIdentity: VIDEO,
      foreignUsername: 'climber',
      thumbnail: '/static/beta-link-thumbnails/tiktok/x.jpg',
      isListed: true,
      createdByUserId: owner,
      ...change,
    });
  }
  /** A row that a sync wrote: nobody's, and without its identity. */
  const addSyncedLink = (climb: Climb = on, link = OTHER_SPELLING) =>
    addLink(climb, { link, videoIdentity: null, createdByUserId: null });
  async function addLog({ boardName, climbUuid }: Climb = on, userId = owner) {
    const uuid: string = randomUUID();
    const send = { angle: 40, status: 'send' as const, climbedAt: '2026-10-01 10:00:00' };
    await db.insert(schema.boardseshTicks).values({ uuid, userId, boardType: boardName, climbUuid, ...send });
    return uuid;
  }

  const admin = await addAdmin();

  const report = (reporterId: string, { on: climb = on, link = LINK, reason = 'SPAM', note }: Report = {}) =>
    betaLinkReportMutations.reportBetaLink(
      null,
      { input: { boardType: climb.boardName, climbUuid: climb.climbUuid, link, reason, note } },
      viewer(reporterId),
    );
  const queue = (page: Page = {}, adminId = admin): Promise<BetaLinkReviewPage> =>
    betaLinkReportQueries.betaLinkReports(null, page, viewer(adminId));
  const inQueue = async (climb: Climb = on): Promise<BetaLinkReviewItem | undefined> =>
    (await queue({ limit: 50 })).items.find(isOn(climb));
  const resolve = (
    { on: climb = on, link = LINK, decision = 'TAKE_OFF', reason, upTo }: Answer & { upTo: string },
    adminId = admin,
  ) =>
    betaLinkReportMutations.resolveBetaLinkReports(
      null,
      { input: { boardType: climb.boardName, climbUuid: climb.climbUuid, link, decision, reason, upTo } },
      viewer(adminId),
    );
  /** Answers what is in the queue right now. */
  const decide = async (answer: Answer = {}) => resolve({ ...answer, upTo: (await inQueue(answer.on))!.upTo });

  const reports = () => db.select().from(schema.betaLinkReports).orderBy(asc(schema.betaLinkReports.id));
  const removals = () => db.select().from(schema.betaLinkRemovals).orderBy(asc(schema.betaLinkRemovals.id));
  const rowsOn = ({ boardName, climbUuid }: Climb = on) =>
    db
      .select()
      .from(schema.boardBetaLinks)
      .where(and(eq(schema.boardBetaLinks.boardType, boardName), eq(schema.boardBetaLinks.climbUuid, climbUuid)));
  /** Whether this viewer still sees a link on the climb. Null is somebody signed out. */
  const isShownTo = async (viewerId: string | null, { boardName, climbUuid }: Climb = on) =>
    (
      await betaLinkQueries.betaLinks(
        null,
        { boardType: boardName, climbUuid },
        viewerId ? viewer(viewerId) : signedOut(),
      )
    ).length > 0;
  /** What is in this person's feed, the oldest first. */
  const heardBy = async (userId: string) =>
    (await socialNotificationQueries.notifications(null, { limit: 50 }, viewer(userId))).notifications.reverse();
  const typesHeardBy = async (userId: string) => (await heardBy(userId)).map(({ type }) => type);

  return {
    ...world,
    owner,
    admin,
    on,
    addPerson,
    addAdmin,
    addLink,
    addSyncedLink,
    addLog,
    report,
    queue,
    inQueue,
    resolve,
    decide,
    reports,
    removals,
    rowsOn,
    isShownTo,
    heardBy,
    typesHeardBy,
  };
}

export type BetaLinkReportWorld = Awaited<ReturnType<typeof betaLinkReportWorld>>;
