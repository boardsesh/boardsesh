// The Session tab's tick rows during a session (SessionHistoryRowView), in the
// rounded card InSessionView draws them in: a flash, a send, an attempt with
// board art, and the text fallback for a climb whose board cannot resolve.

import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useStoryBoardFixture } from '../../dev/stories/story-board-fixture';
import { renderStoryClimbContent, StoryClimbArtObserverProvider } from '../../dev/stories/StoryClimbRow';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { gradeBadgeColor } from '../you/profile-chart-colors';
import { SessionHistoryRowView, type SessionHistoryStatus } from './SessionHistoryRowView';

const STATUSES: SessionHistoryStatus[] = ['flash', 'send', 'attempt'];
const plainWrap = (children: ReactNode, style: StyleProp<ViewStyle>) => <View style={style}>{children}</View>;

function SessionHistoryRowsStory({ onReady, onError }: StoryRenderControls) {
  const { board, climbs } = useStoryBoardFixture();
  const { systemColors } = useTheme();
  const shown = useMemo(() => climbs.slice(0, STATUSES.length), [climbs]);
  // Ready once every row's board art has painted.
  const displayed = useRef(new Set<string>());
  const handleDisplayed = useCallback(
    (uuid: string) => {
      displayed.current.add(uuid);
      if (shown.every((climb) => displayed.current.has(climb.uuid))) {
        onReady();
      }
    },
    [shown, onReady],
  );
  const rows = [
    ...shown.map((climb, index) => (
      <SessionHistoryRowView
        key={climb.uuid}
        status={STATUSES[index]!}
        wrap={plainWrap}
        fallback={{ title: climb.name, subtitle: '', gradeLabel: null, gradeColor: undefined }}
        climbContent={renderStoryClimbContent({
          climb,
          boardName: board.boardName,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
          angle: board.angle,
          showAscentStatus: false,
        })}
      />
    )),
    <SessionHistoryRowView
      key="fallback"
      status="send"
      wrap={plainWrap}
      fallback={{
        title: 'Crimp ladder',
        subtitle: 'Sam · 3 attempts · 12m ago',
        gradeLabel: 'V5',
        gradeColor: gradeBadgeColor('6c/V5'),
      }}
    />,
  ];
  return (
    <StoryClimbArtObserverProvider onDisplayed={handleDisplayed} onError={onError}>
      <View style={styles.page}>
        {rows.map((row, index) => (
          <View
            key={row.key}
            style={[
              { backgroundColor: systemColors.secondaryBackground },
              index === 0 && styles.first,
              index === rows.length - 1 && styles.last,
            ]}
          >
            {row}
          </View>
        ))}
      </View>
    </StoryClimbArtObserverProvider>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing[4] },
  // InSessionView's historyListFirst / historyListLast.
  first: {
    marginTop: spacing[2],
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  last: { borderBottomLeftRadius: borderRadius.lg, borderBottomRightRadius: borderRadius.lg, overflow: 'hidden' },
});

const stories: StoryModule = {
  title: 'Session / Tick rows',
  stories: {
    card: {
      name: 'Flash, send, attempt and the text fallback',
      readiness: 'explicit',
      render: (controls) => <SessionHistoryRowsStory {...controls} />,
    },
  },
};

export default stories;
