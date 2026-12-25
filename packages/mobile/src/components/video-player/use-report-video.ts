import { useQueryClient } from '@tanstack/react-query';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { reportTrouble } from '../../lib/climb-videos/report-video';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportClimbVideo } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { useReport, type Report } from '../report-problem/use-report';

export type VideoReport = Report<ClimbVideoReportReason>;

/**
 * Reports the video on screen. It leaves the climber's view the moment they send it, everywhere, and only
 * comes back when the report did not go through.
 */
export function useReportVideo({ id, climber }: ShownVideo, generation: number, onGone: () => void) {
  const client = useQueryClient();
  return useReport<ClimbVideoReportReason>({
    generation,
    source: 'climb-video',
    send: (reason, note) => reportClimbVideo(id, reason, note),
    troubleOf: reportTrouble,
    hide: () => goneVideos.hide([id]),
    show: () => goneVideos.show(id),
    refresh: () => refreshVideoLists(client),
    climber,
    onSent: () => onGone(),
  });
}
