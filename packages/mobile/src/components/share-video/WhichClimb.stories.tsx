import { useMemo, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { STORY_ASCENTS } from '../../dev/fixtures/ascents';
import { FLAT_STILL } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryClimbRows } from '../../dev/stories/use-story-climb-rows';
import { nowMs } from '../../lib/clock';
import type { ClimbChoice } from '../../lib/which-climb/climb-choices';
import { projectOf, suggestedClimbs } from '../../lib/which-climb/which-climb-list';
import { AlwaysDark } from '../../providers/theme-provider';
import { storyColors } from '../story-player/story-palette';
import { PostPage } from '../video-post/PostPage';
import { usePageTop } from '../video-post/use-page-top';
import { WhichClimbView } from '../which-climb/WhichClimbView';
import { CantPostView } from './CantPostView';
import { HurdleView } from './HurdleView';
import { SharedVideoCard } from './SharedVideoCard';
import type { CantPostReason, Hurdle } from './share-video-step';

// "Which climb?" for a video shared from Photos (#9081). One flat colour stands in for the footage.

const noop = () => {};
const HOUR_MS = 60 * 60_000;
const [CLOSEST] = STORY_ASCENTS;
const Video = ({ filmedMs }: { filmedMs: number | null }) => (
  <SharedVideoCard
    still={<Image source={{ uri: FLAT_STILL }} style={{ width: '100%', height: '100%' }} />}
    seconds={24}
    filmedMs={filmedMs}
  />
);

const NOTHING = {
  hasFailed: false,
  isLoadingMore: false,
  onEndReached: noop,
  onShowMore: noop,
  onRetry: noop,
} as const;
const CANCEL = { kind: 'cancel', onPress: noop } as const;

function Page({ children }: { children: ReactNode }) {
  const paddingTop = usePageTop();
  return (
    <AlwaysDark>
      <View style={[styles.page, { paddingTop }]}>{children}</View>
    </AlwaysDark>
  );
}

const NoBoardsStory = () => (
  <Page>
    <WhichClimbView
      title="Which climb?"
      leading={CANCEL}
      video={<Video filmedMs={nowMs() - 2 * HOUR_MS} />}
      isShared
      text=""
      onChangeText={noop}
      name=""
      list={{ ...NOTHING, items: [], state: 'no-boards' }}
      isOffline={false}
      isBusy={false}
      renderClimb={() => <></>}
    />
  </Page>
);

/** Logged 90 seconds after it was filmed. */
const closest = (filmedMs: number): ClimbChoice => ({
  project: projectOf({ kind: 'log', key: '', log: CLOSEST }),
  kind: 'nearby',
  wallAt: null,
  tickAt: filmedMs + 90_000,
  needsAngle: false,
});

function ChooseStory({ hasMatch, ...controls }: StoryRenderControls & { hasMatch: boolean }) {
  const [text, setText] = useState('');
  const [filmedMs] = useState(() => nowMs() - 2 * HOUR_MS);
  const rows = useStoryClimbRows(controls);
  const list = useMemo(
    () => ({
      ...NOTHING,
      items: suggestedClimbs(hasMatch ? [closest(filmedMs)] : [], STORY_ASCENTS),
      state: 'ready' as const,
    }),
    [hasMatch, filmedMs],
  );
  return (
    <Page>
      <WhichClimbView
        title="Which climb?"
        leading={CANCEL}
        video={<Video filmedMs={hasMatch ? filmedMs : null} />}
        isShared
        text={text}
        onChangeText={setText}
        name=""
        list={list}
        isOffline={false}
        isBusy={false}
        {...rows}
      />
    </Page>
  );
}

const CLOSE = { title: '', leading: { kind: 'close', onPress: noop } } as const;

const HurdleStory = ({ hurdle }: { hurdle: Hurdle }) => (
  <AlwaysDark>
    <PostPage bar={CLOSE}>
      <HurdleView hurdle={hurdle} onSignIn={noop} onRetry={noop} />
    </PostPage>
  </AlwaysDark>
);

const CantPostStory = ({ reason }: { reason: CantPostReason }) => (
  <AlwaysDark>
    <PostPage bar={CLOSE}>
      <CantPostView
        video={<Video filmedMs={nowMs() - 2 * HOUR_MS} />}
        reason={reason}
        onCompare={noop}
        onAddLink={noop}
      />
    </PostPage>
  </AlwaysDark>
);

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });

export default {
  title: 'Video / Which climb',
  stories: {
    match: {
      name: 'A climb logged close to when it was filmed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ChooseStory {...controls} hasMatch />,
    },
    noMatch: {
      name: 'The file does not say when it was filmed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ChooseStory {...controls} hasMatch={false} />,
    },
    noBoards: {
      name: 'No board and nothing logged yet',
      layout: 'fullscreen',
      render: () => <NoBoardsStory />,
    },
    signedOut: {
      name: 'Signed out',
      layout: 'fullscreen',
      render: () => <HurdleStory hurdle="signed-out" />,
    },
    tooLarge: {
      name: 'Over 4 GB',
      layout: 'fullscreen',
      render: () => <HurdleStory hurdle="too-large" />,
    },
    cantPost: {
      name: 'Can’t post yet: Compare tries or a reel link',
      layout: 'fullscreen',
      render: () => <CantPostStory reason="not-yet" />,
    },
    sideways: {
      name: 'Filmed sideways: Compare tries or a reel link',
      layout: 'fullscreen',
      render: () => <CantPostStory reason="sideways" />,
    },
  },
} satisfies StoryModule;
