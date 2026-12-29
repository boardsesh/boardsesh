import type { Comparison } from '../../lib/video-compare/comparison';
import { CompareExportPage } from './CompareExportPage';
import type { CompareTopBarProps } from './CompareTopBar';
import type { StandingPictures } from './make-shared-video';
import type { MakingVideo } from './use-share-comparison';

export type SharingPageProps = Omit<CompareTopBarProps, 'menu' | 'share'> & {
  comparison: Pick<Comparison, 'owner' | 'id' | 'videos'>;
  making: MakingVideo;
  percent: number;
  onStanding: (pictures: StandingPictures) => void;
  onCancel: () => void;
};

/** In place of the videos while one is made of them. */
export function SharingPage(props: SharingPageProps) {
  return <CompareExportPage {...props} />;
}
