// The line about videos that are only in iCloud, without an archive or the phone's photos.
import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StoryModule } from '../../dev/stories/types';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CloudLineView } from './CloudLine';
import type { CloudLineStage } from './use-cloud-line';
import { useDataQuestion } from './use-may-fetch';

const noop = () => {};

function Lines({ stages, onGet = noop }: { stages: readonly CloudLineStage[]; onGet?: () => void }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <ScrollView
        style={styles.stage}
        contentContainerStyle={[styles.lines, { paddingTop: top + spacing[4], paddingBottom: bottom }]}
      >
        {stages.map((stage, index) => (
          <CloudLineView key={index} stage={stage} onGet={onGet} onCancel={noop} />
        ))}
      </ScrollView>
    </AlwaysDark>
  );
}

const count = 8;
const eight: CloudLineStage = { kind: 'idle', count };

function MobileData() {
  const ask = useDataQuestion();
  const hasAsked = useRef(false);
  useEffect(() => {
    if (!hasAsked.current) {
      hasAsked.current = true;
      void ask(count);
    }
  }, [ask]);
  return <Lines stages={[eight]} onGet={() => void ask(count)} />;
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: storyColors.ground },
  lines: { gap: spacing[2] },
});

const stories: StoryModule = {
  title: 'Beta videos / Videos in iCloud',
  stories: {
    idle: { name: 'Only in iCloud', layout: 'fullscreen', render: () => <Lines stages={[eight]} /> },
    running: {
      name: 'On their way',
      layout: 'fullscreen',
      render: () => <Lines stages={[{ kind: 'running', hold: null, count: { number: 3, total: 8 } }]} />,
    },
    some: {
      name: 'Before the whole list is known',
      layout: 'fullscreen',
      render: () => (
        <Lines
          stages={[
            { kind: 'idle', count: null },
            { kind: 'running', hold: null, count: null },
          ]}
        />
      ),
    },
    failed: {
      name: 'Some did not come through',
      layout: 'fullscreen',
      render: () => (
        <Lines
          stages={[
            { kind: 'failed', count: 2, isFull: false },
            { kind: 'failed', count: 5, isFull: true },
          ]}
        />
      ),
    },
    offline: {
      name: 'No signal, and paused on mobile data',
      layout: 'fullscreen',
      render: () => (
        <Lines
          stages={[
            { kind: 'running', hold: 'offline', count: { number: 3, total: 8 } },
            { kind: 'running', hold: 'data', count: { number: 3, total: 8 } },
          ]}
        />
      ),
    },
    data: { name: 'Question about mobile data', layout: 'fullscreen', render: () => <MobileData /> },
  },
};
export default stories;
