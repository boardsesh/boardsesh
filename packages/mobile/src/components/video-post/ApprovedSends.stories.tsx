import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { climbLog } from '../../dev/fixtures/climb-logs';
import { CREW_BOARD, HOME_WALL, HOMEWALL_SIZES, NAMED_BOARD } from '../../dev/fixtures/videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import { AlwaysDark } from '../../providers/theme-provider';
import type { LogOnPost } from './log-on-post';
import { SendDetails, type PlaceOnDetails } from './SendDetails';
import type { NewLog } from './use-save-new-log';
import { targetWithoutClimb } from './video-post-target';

// The page before Post: what goes up, who can watch it, and the board it names.

const noop = () => {};
const HOMEWALL = 8;
// The rows can ask the catalogue for a grade. These have one, so nothing is fetched.
const queryClient = new QueryClient();
const send = (name: string, grade: string) =>
  targetWithoutClimb({ boardName: 'kilter', uuid: name, name, angle: 35, isMirror: false }, grade);
const SENDS = [
  send('Left Hand First', '7a/V6'),
  send('Fender Bender', '6b/V4'),
  send('Everything Is Better On The Other Side', '6c+/V5'),
];

type DetailsProps = {
  count?: number;
  /** Undefined: nobody has said which. */
  board?: ClimbVideoBoard | null;
  hasBoards?: boolean;
  /** They have no board of their own, only a size to say. */
  hasOnlySizes?: boolean;
  /** How big they said the wall was. */
  size?: ClimbVideoWallSize;
  isNewLog?: boolean;
  isBusy?: boolean;
  isLinked?: boolean;
  /** Of the last one. */
  wrong?: 'waiting' | 'logChanged';
  /** The last one is for others than the rest. */
  isMixed?: boolean;
};

function Details({
  count = 2,
  board: given,
  hasBoards = true,
  hasOnlySizes = false,
  size,
  isNewLog = false,
  isBusy = false,
  isLinked = true,
  wrong,
  isMixed = false,
  onReady,
  onError,
}: DetailsProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const [chosen, setChosen] = useState<string | null | undefined>(
    given === undefined ? undefined : (given?.uuid ?? null),
  );
  const [chosenSizeId, setSizeId] = useState<number | null>(size?.id ?? null);
  const [form, setForm] = useState<NewLog>({ status: 'send', tries: 3 });
  if (!photos) {
    return null;
  }
  const boards = hasOnlySizes ? [] : [NAMED_BOARD, CREW_BOARD, HOME_WALL];
  const sizes = hasOnlySizes || size ? HOMEWALL_SIZES : null;
  const placeOf = (index: number): PlaceOnDetails => {
    const log = climbLog(`story-${index}`);
    const on: LogOnPost = isNewLog ? { kind: 'new', angle: 35, climbedAt: log.climbed_at } : { kind: 'log', log };
    const choices = {
      logs: [],
      list: 'ready',
      chosenUuid: null,
      newAngle: 35,
      onPick: noop,
      onAskAgain: noop,
    } as const;
    const isForFollowers = isMixed && index === count - 1;
    return {
      log: {
        target: SENDS[index],
        audience: 'public',
        picker: null,
        on,
        choices,
        existingUuid: isNewLog ? null : log.uuid,
        canPick: false,
        form: null,
        isWaiting: false,
        needsGrade: false,
        isChanged: false,
        pin: noop,
        begin: () => async () => ({ uuid: null, audience: 'public', target: SENDS[index] }),
        approve: () => null,
      },
      newLog: isNewLog ? { form, onChange: setForm } : null,
      problem: null,
      isReady: true,
      watchers: isForFollowers ? t('post.followers') : t('sendBatch.whoClimbers'),
      picker: { kind: 'log', uuid: log.uuid },
      board: boards.find(({ uuid }) => uuid === chosen) ?? null,
      wallSize: sizes?.find(({ id }) => id === chosenSizeId) ?? null,
      boardName: 'kilter',
      layoutId: HOMEWALL,
      boards: hasBoards
        ? {
            boards,
            sizes,
            chosenUuid: chosen,
            chosenSizeId,
            list: 'ready',
            onPick: (uuid) => {
              setChosen(uuid);
              setSizeId(null);
            },
            onPickSize: (id) => {
              setChosen(null);
              setSizeId(id);
            },
            onAskAgain: noop,
          }
        : null,
    };
  };
  const words = { waiting: t('sendBatch.waiting'), logChanged: t('sendBatch.logChanged') };
  return (
    <SendDetails
      sends={SENDS.slice(0, count).map((target, index) => {
        const problem = wrong && index === count - 1 ? words[wrong] : null;
        return {
          id: target.climb.uuid,
          target,
          still: <StoryFootage photos={photos} shot={index} onDisplay={onReady} onError={onError} />,
          place: problem ? null : placeOf(index),
          problem,
          onPress: noop,
        };
      })}
      leading={{ kind: 'back', onPress: noop }}
      number={wrong === 'logChanged' ? count - 1 : count}
      isLinked={isLinked}
      isBusy={isBusy}
      onPost={noop}
    />
  );
}

const details = (name: string, props: DetailsProps = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <QueryClientProvider client={queryClient}>
      <AlwaysDark>
        <Details {...controls} {...props} />
      </AlwaysDark>
    </QueryClientProvider>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Details before Post',
  stories: {
    noBoard: details('Nobody has said which board'),
    board: details('With a board', { board: NAMED_BOARD }),
    hidden: details('They don’t show a board', { board: null }),
    homeWall: details('A board only its climber can name', { board: HOME_WALL }),
    size: details('How big the wall was', { board: null, size: HOMEWALL_SIZES[0] }),
    onlySizes: details('No board of their own, and nothing said yet', { hasOnlySizes: true }),
    noBoards: details('None of their boards has the climb', { hasBoards: false }),
    one: details('One send', { count: 1, board: NAMED_BOARD, isLinked: false }),
    newLog: details('One with a new log', { count: 1, board: NAMED_BOARD, isNewLog: true, isLinked: false }),
    mixed: details('For different people', { count: 3, board: NAMED_BOARD, isMixed: true }),
    asking: details('Under the question', { board: NAMED_BOARD, isBusy: true }),
    waiting: details('One without a yes', { count: 3, board: NAMED_BOARD, wrong: 'waiting' }),
    logChanged: details('A log changed right before the question', {
      count: 3,
      board: NAMED_BOARD,
      wrong: 'logChanged',
    }),
  },
};
export default stories;
