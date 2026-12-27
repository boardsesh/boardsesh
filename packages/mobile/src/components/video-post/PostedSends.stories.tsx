import { useTranslation } from 'react-i18next';
import { NAMED_BOARD } from '../../dev/fixtures/videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { videoPlace } from '../../lib/climb-videos/video-place';
import { AlwaysDark } from '../../providers/theme-provider';
import { PostedSendsView, SendRow } from './PostedSendsView';

// Several ticked sends as a list. With none that needs a look it is what is under the question about all of them.

const noop = () => {};
const CLIMBS = ['Left Hand First', 'Everything Is Better On The Other Side', 'No. 15'];

type Where = 'waiting' | 'uploading' | 'queued' | 'live' | 'failed';
type ListProps = { stage?: 'choosing' | 'asking' | 'posting'; rows: readonly Where[] };

function List({ stage = 'choosing', rows, onReady, onError }: ListProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  if (!photos) {
    return null;
  }
  const words: Record<Where, string> = {
    waiting: t('sendBatch.waiting'),
    uploading: t('sent.uploading', { percent: 43 }),
    queued: t('sent.queued'),
    live: t('sent.live'),
    failed: t('sendBatch.skipped'),
  };
  const left = rows.filter((where) => where === 'waiting' || where === 'failed').length;
  return (
    <PostedSendsView
      stage={stage}
      remaining={left}
      number={left}
      failed={null}
      onStop={noop}
      onClose={noop}
      onPost={noop}
    >
      {rows.map((where, index) => (
        <SendRow
          key={CLIMBS[index]}
          still={<StoryFootage photos={photos} shot={index} onDisplay={onReady} onError={onError} />}
          name={CLIMBS[index]}
          about={
            where === 'waiting' || where === 'failed'
              ? `${t('post.everyone')} · ${videoPlace(NAMED_BOARD, 'kilter', t)}`
              : ''
          }
          line={words[where]}
          isWrong={where === 'failed'}
          onPress={stage === 'posting' ? null : noop}
        />
      ))}
    </PostedSendsView>
  );
}

const list = (name: string, props: ListProps): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <List {...controls} {...props} />
    </AlwaysDark>
  ),
});

const WAITING: readonly Where[] = ['waiting', 'waiting', 'waiting'];
const stories: StoryModule = {
  title: 'Beta videos / Several sends',
  stories: {
    asking: list('None needs a look: under the question', { stage: 'asking', rows: WAITING }),
    afterNo: list('None needs a look: after Cancel', { rows: WAITING }),
    posting: list('Posting', { stage: 'posting', rows: ['uploading', 'waiting', 'waiting'] }),
    oneLeft: list('One didn’t post', { rows: ['live', 'failed', 'queued'] }),
    done: list('All on their way', { rows: ['live', 'uploading', 'queued'] }),
  },
};
export default stories;
