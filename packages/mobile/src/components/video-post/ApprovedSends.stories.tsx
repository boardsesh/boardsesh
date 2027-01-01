import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { climbLog } from '../../dev/fixtures/climb-logs';
import { CREW_BOARD, HOME_WALL, HOMEWALL_SIZES, NAMED_BOARD } from '../../dev/fixtures/videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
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
  send('Slow Burn', '6a/V3'),
  send('Paper Tiger', '7a+/V7'),
  send('Loose Change', '6b/V4'),
  send('Night Shift', '6c/V5'),
  send('Second Breakfast', '5+/V2'),
  send('Crosswind', '7a/V6'),
  send('Small Talk', '6a/V3'),
  send('Long Way Round', '6c/V5'),
  send('Last Orders', '6b/V4'),
];

/** Most sends of one evening are in front of one wall, so that is what their stills have to work with. */
const FRAMES = [
  { x: 40, y: 52, zoom: 1.25 },
  { x: 62, y: 60, zoom: 1.6 },
  { x: 30, y: 45, zoom: 1.5 },
  { x: 50, y: 70, zoom: 1.35 },
  { x: 72, y: 48, zoom: 1.45 },
  { x: 45, y: 62, zoom: 1.8 },
];
const [ONE_WALL, OTHER_WALL] = [1, 2];
type StillProps = { photo: string; frame: number; onReady: () => void; onError: (error: unknown) => void };
function Still({ photo, frame, onReady, onError }: StillProps) {
  const { x, y, zoom } = FRAMES[frame % FRAMES.length];
  return (
    <View style={styles.still}>
      <Image
        source={photo}
        style={[styles.still, { transform: [{ scale: zoom }], transformOrigin: `${x}% ${y}%` }]}
        contentFit="cover"
        onDisplay={onReady}
        onError={({ error }) => onError(new Error(error))}
      />
    </View>
  );
}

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
  /** The last one was on another wall, and nobody has said which board that is. */
  isOtherWall?: boolean;
};
type Answer = { uuid: string | null | undefined; sizeId: number | null };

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
  isOtherWall = false,
  onReady,
  onError,
}: DetailsProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const first: Answer = { uuid: given === undefined ? undefined : (given?.uuid ?? null), sizeId: size?.id ?? null };
  const [answers, setAnswers] = useState<readonly Answer[]>(() =>
    SENDS.map((_send, index) => (isOtherWall && index === count - 1 ? { uuid: undefined, sizeId: null } : first)),
  );
  const [audiences, setAudiences] = useState<readonly PrivacyAudience[]>(() =>
    SENDS.map((_send, index) => (isMixed && index === count - 1 ? 'followers' : 'public')),
  );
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
    const { uuid: chosen, sizeId: chosenSizeId } = answers[index];
    const say = (answer: Answer) => setAnswers((before) => before.with(index, answer));
    const wallSize = sizes?.find(({ id }) => id === chosenSizeId) ?? null;
    const board = boards.find(({ uuid }) => uuid === chosen) ?? null;
    const audience = audiences[index];
    return {
      log: {
        target: SENDS[index],
        audience,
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
      watchers: audience === 'followers' ? t('post.followers') : t('sendBatch.whoClimbers'),
      // Of a new log, because that asks no server.
      picker: {
        kind: 'new',
        privacy: {
          enabled: true,
          isPrivate: false,
          revisionChanged: false,
          audience,
          publication: undefined,
          chooseAudience: (next) => setAudiences((before) => before.with(index, next)),
        },
      },
      board,
      wallSize,
      boardName: 'kilter',
      layoutId: HOMEWALL,
      boards: hasBoards
        ? {
            boards,
            sizes,
            chosenUuid: chosen,
            chosenSizeId,
            list: 'ready',
            answer: chosen === undefined ? null : { board, wallSize },
            onAnswer: (answer) =>
              say({
                uuid: answer && !answer.isLeftOpen ? (answer.board?.uuid ?? null) : undefined,
                sizeId: answer?.wallSize?.id ?? null,
              }),
            onPick: (uuid) => say({ uuid, sizeId: null }),
            onPickSize: (sizeId) => say({ uuid: null, sizeId }),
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
          still: (
            <Still
              photo={photos[isOtherWall && index === count - 1 ? OTHER_WALL : ONE_WALL]}
              frame={index}
              onReady={onReady}
              onError={onError}
            />
          ),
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

const WholeScreen = ({ children }: { children: ReactNode }) => children;
const details = (name: string, props: DetailsProps = {}, Phone = WholeScreen): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <QueryClientProvider client={queryClient}>
      <AlwaysDark>
        <Phone>
          <Details {...controls} {...props} />
        </Phone>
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
    oneWall: details('Two sends on one wall', { board: null, size: HOMEWALL_SIZES[0] }),
    twoWalls: details('One on another wall', { count: 3, board: null, size: HOMEWALL_SIZES[0], isOtherWall: true }),
    twoBoards: details('One on a board nobody has named', { count: 3, board: NAMED_BOARD, isOtherWall: true }),
    twelve: details('Twelve sends', { count: 12, board: null, size: HOMEWALL_SIZES[0] }),
    twelveMixed: details('Twelve sends, one on another wall', {
      count: 12,
      board: null,
      size: HOMEWALL_SIZES[0],
      isOtherWall: true,
    }),
    narrow: details(
      'One on another wall, at 375 points',
      { count: 3, board: NAMED_BOARD, isOtherWall: true },
      NarrowPhone,
    ),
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

const styles = StyleSheet.create({ still: { width: '100%', height: '100%', overflow: 'hidden' } });
