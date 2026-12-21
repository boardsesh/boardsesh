// "Your points" (#8409) for the shot round (plan section 4). The screen,
// header, rows, empty states and explainer are the shipped views over the
// shipped view model; only the standing and the history pages are fixtures.
// No network.

import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import {
  STORY_AGE_GATED_STANDING,
  STORY_CONTRIBUTIONS_NOW,
  STORY_EMPTY_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_REVOKED_GROUPS,
  STORY_STANDING,
  type TempRevokedRowStyle,
} from '../../dev/fixtures/contributions';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { readFlashListViewport, useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { useTheme } from '../../providers/theme-provider';
import { Text } from '../Text';
import { ContributionPoints } from './ContributionGroupRow';
import {
  buildContributionsBody,
  type ContributionListRow,
  type ContributionRowModel,
} from './contributions-view-model';
import { ContributionsScreenView } from './ContributionsScreenView';

const noop = () => {};

type StoryProps = StoryRenderControls & {
  standing: ContributionStanding;
  groups: readonly ContributionHistoryGroup[];
  revokedStyle?: TempRevokedRowStyle;
  explainer?: boolean;
};

function rowAssetId(row: ContributionListRow): string | null {
  return row.type === 'group' && row.row.art.kind === 'climb' ? row.row.art.climbUuid : null;
}

/** Option B for the shot round only: the lost points struck through instead of the dash. */
function StruckPoints({ row }: { row: ContributionRowModel }) {
  const { systemColors } = useTheme();
  if (!row.revoked) {
    return <ContributionPoints label={row.pointsLabel} />;
  }
  return (
    <Text variant="body" emphasized color={systemColors.secondaryLabel} style={styles.struck}>
      {`+${row.points}`}
    </Text>
  );
}

function renderStruckPoints(row: ContributionRowModel) {
  return <StruckPoints row={row} />;
}

function ContributionsStory({ standing, groups, revokedStyle = 'dash', explainer = false, onReady }: StoryProps) {
  const { t, i18n } = useTranslation('contributions');
  const bottomInset = useStoryBottomInset();
  const locale = i18n.language;
  const body = useMemo(
    () =>
      buildContributionsBody({
        blockedReason: null,
        loading: false,
        signedOut: false,
        standing,
        groups,
        t,
        locale,
        now: STORY_CONTRIBUTIONS_NOW,
      }),
    [standing, groups, t, locale],
  );
  const rows = body.kind === 'history' ? body.rows : EMPTY_ROWS;

  const listRef = useRef<FlashListRef<ContributionListRow>>(null);
  const { onDisplayed, onInitialViewport } = useVisibleArtReadiness(rowAssetId, onReady);
  const handleLoad = useCallback(() => {
    const list = listRef.current;
    if (list && rows.length > 0 && !explainer) {
      onInitialViewport(readFlashListViewport(list, rows));
    }
  }, [onInitialViewport, rows, explainer]);

  return (
    <ContributionsScreenView
      body={body}
      explainerVisible={explainer}
      onOpenExplainer={noop}
      onCloseExplainer={noop}
      onExplainerPresented={explainer ? onReady : undefined}
      onRetry={noop}
      onSignIn={noop}
      paddingBottom={bottomInset + 24}
      onArtDisplayed={onDisplayed}
      renderPoints={revokedStyle === 'strikethrough' ? renderStruckPoints : undefined}
      listRef={listRef}
      onLoad={handleLoad}
    />
  );
}

const EMPTY_ROWS: ContributionListRow[] = [];

const styles = StyleSheet.create({
  struck: { fontVariant: ['tabular-nums'], textDecorationLine: 'line-through' },
});

function screenStory(name: string, props: Omit<StoryProps, keyof StoryRenderControls>) {
  // Board art and the opening sheet report readiness themselves; an empty state is ready at layout.
  const explicit = props.groups.length > 0 || props.explainer === true;
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    tabRoot: false,
    readiness: explicit ? ('explicit' as const) : ('layout' as const),
    render: (controls: StoryRenderControls) => <ContributionsStory {...props} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'Contributions / Your points',
  stories: {
    populated: screenStory('Two months: grouped sends, first beta, stars and invites', {
      standing: STORY_STANDING,
      groups: STORY_POPULATED_GROUPS,
    }),
    revokedA: screenStory('Taken back, option A: dash and pill (ships)', {
      standing: STORY_STANDING,
      groups: STORY_REVOKED_GROUPS,
      revokedStyle: 'dash',
    }),
    revokedB: screenStory('Taken back, option B: points struck through (shot round only)', {
      standing: STORY_STANDING,
      groups: STORY_REVOKED_GROUPS,
      revokedStyle: 'strikethrough',
    }),
    emptyUnderTen: screenStory('No points yet: first rung at 10 points', {
      standing: STORY_EMPTY_STANDING,
      groups: [],
    }),
    emptyAgeGated: screenStory('New account: the day points start', {
      standing: STORY_AGE_GATED_STANDING,
      groups: [],
    }),
    explainer: screenStory('How points work', {
      standing: STORY_EMPTY_STANDING,
      groups: [],
      explainer: true,
    }),
  },
};

export default stories;
