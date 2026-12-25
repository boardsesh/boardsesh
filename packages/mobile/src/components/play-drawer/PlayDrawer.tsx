import { LinkReportHost } from '../link-reports/LinkReportHost';
import { CompareReelHost } from '../video-compare/CompareReelHost';
import { VideoPostHost } from '../video-post/VideoPostHost';
import { PlayCore, type PlayDrawerProps } from './PlayCore';

export { SHARED_BROWSE_LATCH_RELEASE_MS, type PlayDrawerOpenOptions, type PlayDrawerOpenTarget } from './PlayCore';

/** Route and persistent pane share one authoritative player core. */
export function PlayDrawer(props: PlayDrawerProps) {
  if (props.presentation === 'pane') {
    // Hosted by the tabs: turning or folding the device can take the pane away.
    return <PlayCore {...props} />;
  }
  return (
    <CompareReelHost>
      <LinkReportHost>
        <VideoPostHost>
          <PlayCore {...props} />
        </VideoPostHost>
      </LinkReportHost>
    </CompareReelHost>
  );
}
