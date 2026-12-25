import { randomUUID } from 'node:crypto';
import { notifications } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import type { REPORT_ANSWER_NOTICE_TYPES } from '../../graphql/resolvers/shared/notification-feed-types';
import { publishNamelessNotices } from '../nameless-notices';
import { enrichLinkNotices } from './link-notices';

// What climbers hear about a report on a climber (docs/product/climber-reports.md) or
// on a link (docs/product/beta-link-reports.md).
//
// - No actor, ever. Nothing at all to a climber who was reported, and whoever added a
//   link only hears that it came off, never that somebody reported it.
// - What came of it is in the type or nowhere. Nothing in here may say what an admin
//   did about a climber, or how many reported.
// - Written in the caller's transaction, sent out once it is committed. In the app
//   only, no push. An app that does not know the type shows its general line.

export type ReportAnswer = {
  recipientId: string;
  type: (typeof REPORT_ANSWER_NOTICE_TYPES)[number];
  /**
   * What it is about: the climber's id, or `linkEntityId`. The feed groups by it, so
   * two of these stay apart.
   */
  entityId: string;
};

/** Lock the recipients first, see `lockAccounts`. */
export async function sendReportAnswers(tx: DbTransaction, answers: ReportAnswer[]) {
  if (answers.length === 0) {
    return;
  }
  const written = await tx
    .insert(notifications)
    .values(answers.map((answer) => ({ ...answer, uuid: randomUUID() })))
    .returning();
  publishNamelessNotices(tx, written, enrichLinkNotices);
}
