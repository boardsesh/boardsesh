import { enrichVideoNotices } from '../../../services/hosted-beta/notices';
import { enrichDirectoryNotices } from './directory-reports/notices';

type NoticeHolders = Parameters<typeof enrichDirectoryNotices>[0] & Parameters<typeof enrichVideoNotices>[0];

/** Adds what a notice about a report is about: a board or a gym, or a video on a climb. */
export async function enrichReportNotices(holders: NoticeHolders, recipientId: string) {
  await enrichDirectoryNotices(holders, recipientId);
  await enrichVideoNotices(holders, recipientId);
}
