import { enrichVideoSocialNotices } from '../../../services/hosted-beta/likes';
import { enrichVideoNotices } from '../../../services/hosted-beta/notices';
import { enrichLinkNotices } from '../../../services/report-answers/link-notices';
import { enrichDirectoryNotices } from './directory-reports/notices';

type NoticeHolders = Parameters<typeof enrichDirectoryNotices>[0] &
  Parameters<typeof enrichVideoNotices>[0] &
  Parameters<typeof enrichLinkNotices>[0] &
  Parameters<typeof enrichVideoSocialNotices>[0];

/** Adds what a notice is about: a report on a board, a gym, a video or a link, or a like or a comment on a video. */
export async function enrichReportNotices(holders: NoticeHolders, recipientId: string) {
  await enrichDirectoryNotices(holders, recipientId);
  await enrichVideoNotices(holders, recipientId);
  await enrichLinkNotices(holders, recipientId);
  await enrichVideoSocialNotices(holders, recipientId);
}
