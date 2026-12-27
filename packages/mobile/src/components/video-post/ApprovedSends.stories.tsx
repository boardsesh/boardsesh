import { useTranslation } from 'react-i18next';
import { NAMED_BOARD } from '../../dev/fixtures/videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { videoPlace } from '../../lib/climb-videos/video-place';
import { AlwaysDark } from '../../providers/theme-provider';
import { ApprovedSendsView, SendRow } from './ApprovedSendsView';

// Several ticked sends as a list. With none that needs a look it is what is under the question about all of them.

const noop = () => {};
const CLIMBS = ['Left Hand First', 'Everything Is Better On The Other Side', 'No. 15'];

type Where = 'waiting' | 'failed';
type ListProps = { isAsking?: boolean; rows: readonly Where[] };

function List({ isAsking = false, rows, onReady, onError }: ListProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  if (!photos) {
    return null;
  }
  const words: Record<Where, string> = {
    waiting: t('sendBatch.waiting'),
    failed: t('sendBatch.logChanged'),
  };
  return (
    <ApprovedSendsView isAsking={isAsking} remaining={rows.length} number={rows.length} onClose={noop} onPost={noop}>
      {rows.map((where, index) => (
        <SendRow
          key={CLIMBS[index]}
          still={<StoryFootage photos={photos} shot={index} onDisplay={onReady} onError={onError} />}
          name={CLIMBS[index]}
          about={`${t('post.everyone')} · ${videoPlace(NAMED_BOARD, 'kilter', t)}`}
          line={words[where]}
          isWrong={where === 'failed'}
          onPress={noop}
        />
      ))}
    </ApprovedSendsView>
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
    asking: list('None needs a look: under the question', { isAsking: true, rows: WAITING }),
    afterNo: list('None needs a look: after Cancel', { rows: WAITING }),
    logChanged: list('A log changed right before the question', { rows: ['waiting', 'failed', 'waiting'] }),
  },
};
export default stories;
