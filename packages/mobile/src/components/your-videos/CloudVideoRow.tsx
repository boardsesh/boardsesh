import { memo } from 'react';
import type { Archive } from '../../lib/attempts/use-archive';
import { useCloudMarkWords } from '../attempts/use-cloud-line';
import { VideoRow, type VideoRowProps } from './VideoRow';

export type RowOfVideo = Omit<VideoRowProps, 'cloud'>;

/** The row of a saved video, which says how it stands with iCloud. Only this one draws again when that changes. */
export const CloudVideoRow = memo(function CloudVideoRow({ archive, ...row }: RowOfVideo & { archive: Archive }) {
  return <VideoRow {...row} cloud={useCloudMarkWords(archive, row.video.id)} />;
});
