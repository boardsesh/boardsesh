import { and, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { boardBetaLinks } from '../schema/index';
import { betaLinkRemovals, betaLinkReports } from '../schema/app/beta-link-reports';

/** What the rules below need to know of a link. The three always come from the same row. */
export type BetaLinkColumns = { boardType: SQLWrapper; climbUuid: SQLWrapper; link: SQLWrapper };

// The two addresses that `betaLinkIdentity` knows, as Postgres spells them. JavaScript's
// `.` stops at a line break and Postgres's doesn't, so the four line breaks are written
// out. `beta-link-identity-sql.test.ts` holds both languages to the same answers.
const INSTAGRAM_VIDEO = String.raw`(?i)^https://(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|tv)/([A-Za-z0-9_-]+)/?(?:[?#][^\n\r\u2028\u2029]*)?$`;
const TIKTOK_VIDEO = String.raw`(?i)^https://(?:[a-z0-9-]+\.)*tiktok\.com/@[A-Za-z0-9_.-]+/video/([0-9]+)`;

/**
 * `betaLinkIdentity` of `@boardsesh/shared-schema` in SQL: which video a link is of,
 * whatever the rest of its address says. Always from the link itself, because
 * `board_beta_links.video_identity` is null on every row that a sync wrote.
 *
 * As text, for whoever builds plain SQL. `column` goes in as it is: never an input.
 */
export function betaLinkIdentityText(column: string): string {
  return `COALESCE('instagram:' || substring(${column} from '${INSTAGRAM_VIDEO}'), 'tiktok:' || substring(${column} from '${TIKTOK_VIDEO}'), 'raw:' || ${column})`;
}

/** The same for a Drizzle query. The patterns are part of the statement, not parameters. */
export function betaLinkIdentitySql(link: SQLWrapper): SQL {
  return sql`COALESCE('instagram:' || substring(${link} from ${sql.raw(`'${INSTAGRAM_VIDEO}'`)}), 'tiktok:' || substring(${link} from ${sql.raw(`'${TIKTOK_VIDEO}'`)}), 'raw:' || ${link})`;
}

/**
 * This link is not on `list`, as far as each row of it reaches: NOT_THE_CLIMB is about
 * that one climb, every other reason about the video wherever it is.
 *
 * A NOT EXISTS says the same in fewer words, but it made the "With beta videos" count
 * ten times slower. Getting an identity out of an address takes Postgres about
 * 8 microseconds, and that filter can go past every link there is. So a quick look goes
 * first. What follows the first colon of an identity is the media id or the whole link,
 * and the id is easy to cut out: the fifth part of an Instagram address, up to `?` or `#`,
 * or the digits that begin the sixth part of a TikTok address, the kind with an `@name`
 * in it. That look can take a link for one on the list, but it never misses one, and only
 * those few get the exact answer.
 *
 * The list is short, so each look has it as one object, made once for a query. Postgres
 * then sees two plain operators and keeps the plan that it would have had without this
 * rule. With a subquery for each link it left some cheap ones.
 */
function notOnList(beta: BetaLinkColumns, list: SQL): SQL {
  const { boardType, climbUuid, link } = beta;
  const identity = betaLinkIdentitySql(link);
  return sql`NOT (
    COALESCE((SELECT jsonb_object_agg(substr(video_identity, strpos(video_identity, ':') + 1), 1) FROM ${list}), '{}')
      ?| ARRAY[${link}, CASE
        WHEN split_part(${link}, '/', 4) LIKE '@%' THEN substring(split_part(${link}, '/', 6) from '^[0-9]+')
        ELSE split_part(split_part(split_part(${link}, '/', 5), '?', 1), '#', 1)
      END]
    AND COALESCE((SELECT jsonb_object_agg(
        CASE WHEN reason = 'NOT_THE_CLIMB' THEN board_type || ' ' || climb_uuid || ' ' || video_identity ELSE video_identity END, 1
      ) FROM ${list}), '{}')
      ?| ARRAY[${identity}, ${boardType} || ' ' || ${climbUuid} || ' ' || ${identity}]
  )`;
}

/**
 * No admin took this link off. It is worked out on every read, so a row that a sync
 * writes again stays off too.
 */
export function linkNotTakenOff(beta: BetaLinkColumns): SQL {
  return notOnList(beta, sql`${betaLinkRemovals}`);
}

/** This viewer didn't report the link. What an admin answered to the report changes nothing. */
export function linkNotReportedBy(viewerId: string, beta: BetaLinkColumns): SQL {
  return notOnList(beta, sql`${betaLinkReports} WHERE reporter_id = ${viewerId}`);
}

/**
 * Every read that shows a beta link to somebody goes through this. Who may see its
 * author, log and climb is another question: `betaPrivacyCondition` in the backend.
 */
export function betaLinkShownCondition(
  viewerId: string | null | undefined,
  beta: BetaLinkColumns = boardBetaLinks,
): SQL {
  return viewerId ? and(linkNotTakenOff(beta), linkNotReportedBy(viewerId, beta))! : linkNotTakenOff(beta);
}

/**
 * The climb has at least one beta link that somebody could watch: listed, or
 * without a word about that, and not taken off. For the "With beta videos" filter,
 * which is the same for everybody.
 */
export function hasBetaVideoCondition(boardName: string, climbUuid: SQLWrapper): SQL {
  return sql`EXISTS (
      SELECT 1
      FROM ${boardBetaLinks} bl
      WHERE bl.board_type = ${boardName}
        AND bl.climb_uuid = ${climbUuid}
        AND bl.is_listed IS NOT FALSE
        AND ${linkNotTakenOff({ boardType: sql`bl.board_type`, climbUuid: sql`bl.climb_uuid`, link: sql`bl.link` })}
    )`;
}
