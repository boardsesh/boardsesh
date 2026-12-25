import { useEffect } from 'react';
import { Image } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FLAT_STILL, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { VideoPageScene } from '../../dev/stories/VideoPageScene';
import { whyInFeed } from '../../lib/climb-videos/feed-reason';
import { AlwaysDark } from '../../providers/theme-provider';
import { FeedEnd } from './FeedEnd';
import type { RestOfList } from './use-video-list';

// Fresh beta in the player (#9148): why a video is there, under the names, and the page after the last one.

const noop = () => {};
const theirs = theirVideo();

function ReasonStory({ reason, video = theirs, ...controls }: StoryRenderControls & Reason) {
  const { t } = useTranslation('video');
  return <VideoPageScene {...controls} video={video} moment="playing" at={7} why={whyInFeed(reason, video, t)} />;
}
type Reason = { reason: string; video?: typeof theirs };

function EndStory({ rest, onReady, onError }: StoryRenderControls & { rest: RestOfList }) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  // Not read out: the story opens on it.
  return <FeedEnd rest={rest} onTryAgain={noop} isActive={false} onPrevious={noop} onClose={noop} />;
}

const story = (name: string, render: ComponentStory['render']): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <AlwaysDark>{render(controls)}</AlwaysDark>,
});
const because = (name: string, reason: Reason) => story(name, (controls) => <ReasonStory {...controls} {...reason} />);
const end = (name: string, rest: RestOfList) => story(name, (controls) => <EndStory {...controls} rest={rest} />);

const stories: StoryModule = {
  title: 'Beta videos / Fresh beta',
  stories: {
    tried: because('Why: you tried this', { reason: 'TRIED' }),
    followed: because('Why: you follow them', { reason: 'FOLLOWED' }),
    level: because('Why: your level', { reason: 'YOUR_LEVEL' }),
    layout: because('Why: your layout', { reason: 'YOUR_LAYOUT' }),
    boardType: because('Why: another board of the same type', {
      reason: 'YOUR_BOARD_TYPE',
      video: theirVideo({ board: null }),
    }),
    unknownReason: because('A reason this app does not know', { reason: 'FROM_THE_FUTURE' }),
    upToDate: end('Last page: up to date', 'all'),
    more: end('Last page: more on the way', 'coming'),
    failed: end('Last page: the next videos did not load', 'failed'),
  },
};
export default stories;
