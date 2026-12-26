import { getBoardCapabilities } from '@boardsesh/board-config';
import type { Climb } from '@boardsesh/shared-schema';
import { useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { choiceKey, reviewChoices, type ClimbChoice } from '../../lib/attempts/review-choices';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { LoggedTick, ReviewCandidate, ReviewMatch } from '../../lib/attempts/use-review-matches';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { SearchField } from '../SearchField';
import { Text } from '../Text';
import { useBoardSearches } from '../share-video/use-board-searches';
import { useSearchedBoards } from '../share-video/use-searched-boards';
import { storyColors as colors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { AttemptStill } from './AttemptStill';
import { ClimbHeading, type ClimbHeadingProps } from './ClimbHeading';
import { useReviewText } from './review-text';
import { reviewStill } from './review-still';

type Props = {
  archive: Archive;
  /** Everything that gets this climb. */
  chosen: readonly ReadClip[];
  match?: ReviewMatch;
  /** What each log says, because several of one climb can have the same minute. */
  logs?: ReadonlyMap<string, LoggedTick>;
  recent: readonly ReviewCandidate[];
  previous?: AttemptProject | null;
  onChoose: (project: AttemptProject) => void;
  onAskAngle: (project: AttemptProject) => void;
  disabled: boolean;
  Heading?: ComponentType<ClimbHeadingProps>;
};
type Row = { key: string; heading?: string } & (
  | { choice: ClimbChoice; climb?: Climb }
  | { more: string; name: string }
);

function Recording({ archive, chosen }: Pick<Props, 'archive' | 'chosen'>) {
  const { t } = useTranslation('video');
  const { join, span, dateOf } = useReviewText();
  const { clip } = chosen[0];
  const isOne = chosen.length === 1;
  return (
    <View style={styles.recording} accessible>
      <AttemptStill archive={archive} attempt={reviewStill(clip)} compact />
      <Text variant="headline" numeric color={colors.label} style={styles.words}>
        {join(
          dateOf(clip),
          span(chosen.map((reading) => reading.clip)),
          isOne ? formatClock(clip.durationMs / 1000) : t('bulk.videos', { count: chosen.length }),
        )}
      </Text>
    </View>
  );
}

/** Which climb a video shows: what the clock points at first, then a search over the climber's boards. */
export function ReviewChoice({
  archive,
  chosen,
  match,
  logs,
  recent,
  previous,
  onChoose,
  onAskAngle,
  disabled,
  Heading = ClimbHeading,
}: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { join, boardOf, evidence, clock } = useReviewText();
  const { bottom } = useSafeAreaInsets();
  const inset = useMemo(
    () => ({ paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: bottom + spacing[4] }),
    [bottom],
  );
  const { effectiveOffline } = useConnectivity();
  const roster = useSearchedBoards(effectiveOffline);
  const [text, setText] = useState('');
  const { debouncedSearchQuery: name, searchIsDebouncing, canUseSearchQuery } = useDebouncedSearchQuery(text);
  const search = useBoardSearches(roster.boards, name);
  const query = text.trim().toLocaleLowerCase();
  const { project, evidence: reason } = chosen[0];
  const current = reason === 'chosen' ? project : null;

  const offered = useMemo(
    () => reviewChoices({ current, match, previous, recent }),
    [current, match, previous, recent],
  );
  const headingOf = ({ kind, tickAt }: ClimbChoice) => {
    switch (kind) {
      case 'nearby':
        return t('share.closest');
      case 'next':
        return t('bulk.next', { time: clock(tickAt ?? 0) });
      case 'session':
        return t('bulk.session');
      case 'previous':
        return t('bulk.same');
      case 'recent':
        return t('bulk.recent');
      default:
        return undefined;
    }
  };
  const rows: Row[] = [];
  const seen = new Set<string>();
  let shown: string | undefined;
  const put = (row: Row) => {
    rows.push({ ...row, heading: row.heading === shown ? undefined : row.heading });
    shown = row.heading ?? shown;
  };
  for (const choice of offered) {
    if (query && !choice.project.climbName.toLocaleLowerCase().includes(query)) {
      continue;
    }
    seen.add(choiceKey(choice.project));
    put({ key: choiceKey(choice.project) + choice.project.tickUuid, choice, heading: headingOf(choice) });
  }
  if (canUseSearchQuery) {
    for (const { board, climbs, hasMore } of search.results) {
      const { boardName, layoutId, angle } = board.config;
      for (const climb of climbs) {
        const found: AttemptProject = {
          climbName: climb.name ?? '',
          climbUuid: climb.uuid,
          boardName,
          layoutId,
          angle: getBoardCapabilities(boardName).angleBoundClimbs ? (climb.statsAngle ?? angle) : angle,
          isMirror: false,
          tickUuid: null,
          sessionId: null,
        };
        const key = choiceKey(found);
        if (!seen.has(key)) {
          seen.add(key);
          const choice: ClimbChoice = { project: found, kind: 'recent', wallAt: null, tickAt: null, needsAngle: true };
          put({ key, choice, climb, heading: board.name });
        }
      }
      if (hasMore) {
        put({ key: board.key, more: board.key, name: board.name, heading: board.name });
      }
    }
  }

  const waiting = searchIsDebouncing || search.isSearching || roster.isLoading;
  const missing = effectiveOffline ? t('share.notDownloaded', { name: text }) : t('share.notFound', { name: text });
  const empty = query ? missing : t('share.nothingLoggedBody');
  const retry =
    search.hasFailed || roster.hasFailed ? (
      <Button
        variant="tonal"
        title={common('actions.retry')}
        onPress={() => {
          roster.retry();
          search.retry();
        }}
      />
    ) : undefined;
  return (
    <FlatList
      data={rows}
      contentContainerStyle={inset}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      initialNumToRender={8}
      windowSize={5}
      keyExtractor={(row) => row.key}
      ListHeaderComponent={
        <View style={styles.header}>
          <Recording archive={archive} chosen={chosen} />
          <SearchField
            value={text}
            onChangeText={setText}
            placeholder={t('share.search')}
            clearAccessibilityLabel={common('mobile.a11y.clearSearch')}
          />
        </View>
      }
      ListEmptyComponent={!waiting ? <Text color={colors.secondaryLabel}>{empty}</Text> : undefined}
      ListFooterComponent={waiting ? <ActivityIndicator accessibilityLabel={t('share.loading')} /> : retry}
      renderItem={({ item }) => {
        const heading = item.heading ? (
          <Text variant="title3" accessibilityRole="header" color={colors.label} style={styles.section}>
            {item.heading}
          </Text>
        ) : null;
        if ('more' in item) {
          return (
            <>
              {heading}
              <Button
                variant="text"
                title={t('share.more', { board: item.name })}
                onPress={() => search.showMore(item.more)}
              />
            </>
          );
        }
        const { choice, climb } = item;
        const isCurrent = choice.kind === 'current';
        const isFeatured = isCurrent || choice.kind === 'suggested';
        const board = boardOf(choice.project);
        const log = choice.project.tickUuid && !choice.tickAt ? t('attempts.linked') : undefined;
        const when = evidence({ loggedAt: choice.tickAt, litAt: choice.wallAt }) ?? log;
        const status = choice.project.tickUuid && logs?.get(choice.project.tickUuid)?.status;
        const result = status && (status === 'attempt' ? t('bulk.attempt') : t('bulk.ascent'));
        const note = join(choice.kind === 'suggested' && t('bulk.suggested'), result, when);
        return (
          <>
            {heading}
            <PressableSurface
              disabled={disabled}
              style={[styles.choice, isFeatured && styles.featured]}
              feedback="opacity"
              onPress={() => (choice.needsAngle ? onAskAngle(choice.project) : onChoose(choice.project))}
              accessibilityRole="button"
              accessibilityState={{ selected: isCurrent }}
              testID="review-choice"
            >
              <Heading project={choice.project} detail={board} note={note || undefined} climb={climb} />
              {isCurrent ? <Icon name="check.small" size={20} color={colors.accent} /> : null}
            </PressableSurface>
          </>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[4], paddingBottom: spacing[3] },
  recording: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1 },
  section: { marginTop: spacing[4], marginBottom: spacing[1] },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[2], minHeight: 72 },
  featured: {
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
    padding: spacing[3],
    marginBottom: spacing[2],
  },
});
