import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ownVideo } from '../../dev/fixtures/videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import { StoryPage } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { ShownVideo, VideoStage } from '../../lib/climb-videos/shown-video';
import type { PostingNow } from '../../lib/video-post/posting-now';
import { insetGroupedPosition } from '../InsetGroupedCell';
import { SheetTopBar } from '../SheetTopBar';
import { PostingRowView } from '../your-videos/PostingRow';
import { KeepOpenNote } from './KeepOpenNote';
import { PostingCell, PostingVideo } from './PostingVideo';

// How the climber's own posts are doing: the one row in Your videos, and what is on the sheet that it opens.

const noop = () => {};
const ONE: PostingNow = {
  line: 'posting',
  number: 1,
  total: 1,
  onTheirWay: 1,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: 43,
};
const row = (name: string, changes: Partial<PostingNow>, more: Partial<ComponentStory> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  ...more,
  render: () => (
    <StoryPage ground="grouped">
      <PostingRowView posting={{ ...ONE, ...changes }} onOpen={noop} />
    </StoryPage>
  ),
});

const UPLOADING: VideoStage = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };
const DROPPED: VideoStage = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true };
const CLIMBS = ['Left Hand First', 'Everything Is Better On The Other Side', 'No. 15'];

type Sent = { stage: VideoStage; percent?: number; isLogRefused?: boolean };
function Sheet({ sent, onReady, onError }: { sent: readonly Sent[] } & StoryRenderControls) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const [client] = useState(() => new QueryClient());
  const videos = useMemo(
    () =>
      sent.map(({ stage, percent }, index): ShownVideo => {
        const video = ownVideo(stage, percent);
        return { ...video, id: `${video.id}-${index}`, climb: { ...video.climb, name: CLIMBS[index] } };
      }),
    [sent],
  );
  if (!photos) {
    return null;
  }
  const preparing = sent.filter(({ stage }) => stage.kind === 'preparing').length;
  const isAnyOnItsWay = sent.some(({ stage }) => stage.kind !== 'failed' && stage.kind !== 'live');
  return (
    <QueryClientProvider client={client}>
      <StoryPage ground="grouped">
        <SheetTopBar
          title={isAnyOnItsWay ? t('sent.title') : t('sent.failed')}
          leading={{ kind: 'close', onPress: noop }}
        />
        <View>
          {preparing > 0 ? <KeepOpenNote preparing={preparing} /> : null}
          {videos.map((video, index) => {
            const cell = {
              video,
              position: insetGroupedPosition(index, videos.length),
              still: <StoryFootage photos={photos} shot={index} onDisplay={onReady} onError={onError} />,
            };
            if (video.stage.kind !== 'live') {
              return <PostingVideo key={video.id} {...cell} isActive={false} onSeeRules={noop} />;
            }
            // The app asks the server who can watch one that is up.
            return sent[index].isLogRefused ? (
              <PostingCell
                key={video.id}
                {...cell}
                line={t('player.logRefused')}
                isWrong
                answers={[{ title: t('log.change'), onPress: noop }]}
              />
            ) : (
              <PostingCell key={video.id} {...cell} line={t('sent.live')} />
            );
          })}
        </View>
      </StoryPage>
    </QueryClientProvider>
  );
}
const sheet = (name: string, ...sent: readonly Sent[]): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Sheet {...controls} sent={sent} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Posting',
  stories: {
    rowUploading: row('Row: one goes up', {}),
    rowGetting: row('Row: one is made ready', { line: 'getting', preparing: 1, percent: null }),
    rowGettingSeveral: row('Row: the second of five is made ready', {
      line: 'getting',
      number: 2,
      total: 5,
      onTheirWay: 5,
      preparing: 4,
      percent: 9,
    }),
    rowSeveral: row('Row: the second of three', { number: 2, total: 3, onTheirWay: 2, percent: 51 }),
    rowAsks: row('Row: a question about mobile data', { line: 'asks', percent: null }),
    rowWifi: row('Row: waiting for Wi-Fi', { line: 'wifi', total: 2, onTheirWay: 2, percent: null }),
    rowNoSignal: row('Row: no signal', { line: 'signal' }),
    rowFailed: row('Row: one failed', { line: 'failed', total: 0, onTheirWay: 0, failed: 1, percent: null }),
    rowMixed: row('Row: one goes up and one failed', { number: 1, total: 2, onTheirWay: 2, failed: 1 }),
    tabDot: row('The dot on Profile', {}, { tab: 'profile', profileBadge: 'posting' }),
    tabDotFailed: row(
      'The dot on Profile when one failed',
      { line: 'failed', total: 0, onTheirWay: 0, failed: 1, percent: null },
      { tab: 'profile', profileBadge: 'failed' },
    ),
    sheetUploading: sheet('Sheet: one goes up', { stage: UPLOADING, percent: 43 }),
    sheetSeveral: sheet(
      'Sheet: one goes up, one waits, one is made ready',
      { stage: UPLOADING, percent: 43 },
      { stage: { kind: 'queued' } },
      { stage: { kind: 'preparing' } },
    ),
    sheetNoLog: sheet('Sheet: up, and its log didn’t save', { stage: { kind: 'live' }, isLogRefused: true }),
    sheetAsks: sheet('Sheet: a question about mobile data', { stage: { kind: 'mobile-data-question' } }),
    sheetWifi: sheet('Sheet: waiting for Wi-Fi', { stage: { kind: 'waiting-for-wifi' } }),
    sheetNoSignal: sheet('Sheet: no signal', { stage: { kind: 'waiting-for-signal' } }),
    sheetFailed: sheet('Sheet: one failed', { stage: DROPPED }),
    sheetMixed: sheet(
      'Sheet: up, almost up, and one that can’t go again',
      { stage: { kind: 'live' } },
      { stage: { kind: 'almost-live' }, percent: 100 },
      { stage: { kind: 'failed', reason: 'file-gone', canTryAgain: false } },
    ),
  },
};
export default stories;
