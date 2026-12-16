// The Benchmarks card ("Verified" on Kilter) and its detail screen over `profileBenchmarks` fixtures.
// For the largest text sizes, capture `card-states` and `detail-closest` with the simulator's text size
// at accessibility XXXL: the grade rows stack the bar under the grade and the count.
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { Stack } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import {
  BENCHMARKS_CLOSEST,
  BENCHMARKS_NO_LIST,
  BENCHMARKS_ONE_COMPLETE,
  BENCHMARKS_ONLY_ONE,
} from '../../../dev/fixtures/profile-benchmarks-data';
import { ESTABLISHED } from '../../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory } from '../../../dev/fixtures/profile-summary-story';
import { StoryPage, StoryPageLabel } from '../../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { useStoryBottomInset } from '../../../dev/stories/use-story-bottom-inset';
import { benchmarkSetupsOf } from '../../../lib/profile-benchmarks/benchmark-model';
import { ReadableColumn } from '../../ReadableColumn';
import { BenchmarksDetailView } from '../detail/BenchmarksDetailView';
import { ProfileBenchmarksCard } from './ProfileBenchmarksCard';
import { ProfileBenchmarksShelfView } from './ProfileBenchmarksShelf';
import { useBenchmarkModel, useBenchmarkTitle } from './use-benchmark-text';

const noop = () => {};

function StoryCard({ data, allTimeCaption = false }: { data: ProfileBenchmarksData; allTimeCaption?: boolean }) {
  const model = useBenchmarkModel(data);
  return model ? <ProfileBenchmarksCard model={model} allTimeCaption={allTimeCaption} onSeeAll={noop} /> : null;
}

function StoryShelf({ data }: { data: ProfileBenchmarksData }) {
  const model = useBenchmarkModel(data);
  return <ProfileBenchmarksShelfView model={model} stale={false} allTimeCaption onOpen={noop} />;
}

/** Every card state on one page. The board without a list draws nothing under its label. */
function CardStates() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Closest: 14 of 18 V4, V3+ and below done, December scope</StoryPageLabel>
      <StoryCard data={BENCHMARKS_CLOSEST} allTimeCaption />
      <StoryPageLabel>One grade complete, nothing else started (Tension)</StoryPageLabel>
      <StoryCard data={BENCHMARKS_ONE_COMPLETE} />
      <StoryPageLabel>Only one benchmark sent</StoryPageLabel>
      <StoryCard data={BENCHMARKS_ONLY_ONE} />
      <StoryPageLabel>Board without a list: no card</StoryPageLabel>
      <StoryCard data={BENCHMARKS_NO_LIST} />
    </StoryPage>
  );
}

/** The detail screen under the opaque native header ProfileDetailRoute sets. */
function DetailStory({ data }: { data: ProfileBenchmarksData }) {
  const bottomInset = useStoryBottomInset();
  const model = useBenchmarkModel(data);
  const title = useBenchmarkTitle(model?.term ?? 'benchmark');
  const setups = useMemo(() => benchmarkSetupsOf(data), [data]);
  return (
    <>
      <Stack.Screen options={{ headerShown: true, headerTransparent: false, headerBlurEffect: undefined, title }} />
      <ReadableColumn style={styles.fill}>
        <BenchmarksDetailView model={model} setups={setups} onSelectSetup={noop} bottomInset={bottomInset} />
      </ReadableColumn>
    </>
  );
}

function detailStory(name: string, data: ProfileBenchmarksData) {
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    tabRoot: false,
    render: () => <DetailStory data={data} />,
  };
}

function profileStory(name: string, data: ProfileBenchmarksData) {
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    readiness: 'explicit' as const,
    render: (controls: StoryRenderControls) => (
      <ProfileSummaryStory
        fixture={ESTABLISHED}
        body={{
          kind: 'ready',
          sections: ['grades', 'benchmarks', 'climbingDays'],
          shelves: { benchmarks: <StoryShelf data={data} /> },
        }}
        {...controls}
      />
    ),
  };
}

const stories: StoryModule = {
  title: 'Profile / Benchmarks',
  stories: {
    cardStates: { name: 'Card: closest, one complete, only one, no list', render: () => <CardStates /> },
    profileClosest: profileStory('Profile: Verified card under the grades, December scope', BENCHMARKS_CLOSEST),
    profileNoList: profileStory('Profile: board without a list, no card and no gap', BENCHMARKS_NO_LIST),
    detailClosest: detailStory('Detail: Kilter 40°, three setups, every grade', BENCHMARKS_CLOSEST),
    detailOneComplete: detailStory('Detail: Tension, one setup, V3 complete', BENCHMARKS_ONE_COMPLETE),
    detailOnlyOne: detailStory('Detail: one benchmark sent', BENCHMARKS_ONLY_ONE),
    detailNoList: detailStory('Detail: no benchmark sent at this setup', BENCHMARKS_NO_LIST),
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
