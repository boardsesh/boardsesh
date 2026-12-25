import { getBoardCapabilities } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import type { ReviewClip } from '../../lib/attempts/review';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { ReviewCandidate, ReviewMatch } from '../../lib/attempts/use-review-matches';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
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
import { ReviewAngle } from './ReviewAngle';

type Recording = { clip: ReviewClip; archive: Archive };
type Props = Recording & {
  manual?: AttemptProject;
  setManual: (project?: AttemptProject) => void;
  match?: ReviewMatch;
  recent: readonly ReviewCandidate[];
  previous?: AttemptProject | null;
  onChoose: (project: AttemptProject) => void;
  disabled: boolean;
};

type Choice = {
  project: AttemptProject;
  evidence?: ReviewCandidate;
  heading?: string;
  selected?: boolean;
  suggested?: boolean;
  repeat?: boolean;
};
type Row = Choice | { more: string; name: string };

function identity({ boardName, layoutId, climbUuid, angle, isMirror }: AttemptProject) {
  return JSON.stringify([boardName, layoutId, climbUuid, angle, isMirror]);
}

function RecordingHeader({ clip, archive }: Recording) {
  const { t, i18n } = useTranslation('video');
  const date = getCachedDateTimeFormat(i18n.language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const time = getCachedDateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const recorded = clip.filmedMs;
  return (
    <View style={styles.recording} accessible>
      <AttemptStill
        archive={archive}
        attempt={{ ...clip, coverMs: Math.floor(clip.durationMs / 2), local: !clip.missing }}
        style={styles.poster}
      />
      <View style={styles.words}>
        {recorded ? (
          <Text variant="subheadline" color={colors.secondaryLabel}>
            {date.format(recorded)}
          </Text>
        ) : null}
        <Text emphasized variant={recorded ? 'largeTitle' : 'title2'} numeric color={colors.label}>
          {recorded ? time.format(recorded) : t('bulk.unknown')}
        </Text>
        <View style={styles.inline}>
          <Icon name="video" color={colors.secondaryLabel} size={16} />
          <Text variant="footnote" numeric color={colors.secondaryLabel}>
            {formatClock(clip.durationMs / 1000)}
          </Text>
        </View>
      </View>
    </View>
  );
}

function ClimbChoice({ choice, disabled, onPress }: { choice: Choice; disabled: boolean; onPress: () => void }) {
  const { t, i18n } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { project, evidence, heading, selected, suggested } = choice;
  const highlighted = selected || suggested;
  const time = getCachedDateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const title = project.climbName || session('detail.unknownClimb');
  const board = getLayoutDisplayName(project.boardName, project.layoutId);
  const angle = t('compare.angle', { angle: project.angle });
  const detail = [
    highlighted ? t('share.board', { board, angle: project.angle }) : board,
    project.isMirror && t('attempts.mirror'),
  ]
    .filter(Boolean)
    .join(' · ');
  const timing = [
    evidence?.wallAt && t('bulk.wall', { time: time.format(evidence.wallAt) }),
    evidence?.tickAt
      ? t('bulk.logged', { time: time.format(evidence.tickAt) })
      : project.tickUuid && t('attempts.linked'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      {heading ? (
        <Text variant="title3" accessibilityRole="header" color={colors.label} style={styles.section}>
          {heading}
        </Text>
      ) : null}
      <PressableSurface
        disabled={disabled}
        style={[styles.choice, highlighted && styles.featured]}
        feedback="opacity"
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected: !!selected }}
        accessibilityLabel={[suggested && t('bulk.suggested'), title, detail, !highlighted && angle, timing]
          .filter(Boolean)
          .join(', ')}
      >
        {highlighted ? (
          <LinearGradient
            colors={[colors.wash, colors.washClear]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View style={styles.words}>
          {suggested ? (
            <View style={styles.inline}>
              <Icon name={evidence?.wallAt ? 'lightbulb.fill' : 'logbook'} size={16} color={colors.secondaryLabel} />
              <Text variant="footnote" emphasized color={colors.secondaryLabel}>
                {t('bulk.suggested')}
              </Text>
            </View>
          ) : null}
          <Text variant={highlighted ? 'title2' : 'headline'} color={colors.label} emphasized>
            {title}
          </Text>
          <Text variant="subheadline" color={colors.secondaryLabel}>
            {detail}
          </Text>
          {timing ? (
            <Text variant="footnote" color={colors.secondaryLabel}>
              {timing}
            </Text>
          ) : null}
        </View>
        {highlighted ? (
          <View style={[styles.action, selected && styles.checked]}>
            <Icon
              name={selected ? 'check.small' : 'arrow.right'}
              size={20}
              color={selected ? colors.accent : colors.label}
            />
          </View>
        ) : (
          <Text variant="headline" numeric color={colors.secondaryLabel}>
            {angle}
          </Text>
        )}
      </PressableSurface>
    </>
  );
}

export function ReviewChoice({ archive, clip, manual, setManual, match, recent, previous, onChoose, disabled }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { effectiveOffline } = useConnectivity();
  const roster = useSearchedBoards(effectiveOffline);
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const { debouncedSearchQuery: name, searchIsDebouncing, canUseSearchQuery } = useDebouncedSearchQuery(text);
  const search = useBoardSearches(roster.boards, name);
  if (manual) {
    return <ReviewAngle archive={archive} clip={clip} project={manual} onChoose={onChoose} disabled={disabled} />;
  }

  const rows: Row[] = [];
  const seen = new Set<string>();
  const query = text.trim().toLocaleLowerCase();
  if (!query) {
    // A manual correction takes priority over a fresh suggestion after a restart.
    const selected = clip.project;
    const featured = selected ?? match?.suggested?.project;
    if (featured) {
      const key = identity(featured);
      const evidence = match?.candidates.find(
        (item) => identity(item.project) === key && item.project.tickUuid === featured.tickUuid,
      );
      rows.push({ project: featured, evidence, selected: !!selected, suggested: !selected });
      seen.add(key);
    }
    let first = true;
    for (const evidence of match?.candidates ?? []) {
      const key = identity(evidence.project);
      // Separate entries at the same angle may refer to different real ticks.
      if (seen.has(key) && (!evidence.project.tickUuid || evidence.project.tickUuid === featured?.tickUuid)) {
        continue;
      }
      seen.add(key);
      rows.push({ project: evidence.project, evidence, heading: first ? t('share.closest') : undefined });
      first = false;
    }
    if (previous && !seen.has(identity(previous))) {
      seen.add(identity(previous));
      rows.push({ project: { ...previous, tickUuid: null, sessionId: null }, heading: t('bulk.same'), repeat: true });
    }
  }
  let firstRecent = true;
  for (const { project } of recent) {
    if (seen.has(identity(project)) || !project.climbName.toLocaleLowerCase().includes(query)) {
      continue;
    }
    seen.add(identity(project));
    rows.push({ project, heading: firstRecent ? t('bulk.recent') : undefined });
    firstRecent = false;
  }
  if (canUseSearchQuery) {
    for (const { board, climbs, hasMore } of search.results) {
      const { boardName, layoutId, angle } = board.config;
      let firstOnBoard = true;
      for (const climb of climbs) {
        const project = {
          climbName: climb.name ?? '',
          climbUuid: climb.uuid,
          boardName,
          layoutId,
          angle: getBoardCapabilities(boardName).angleBoundClimbs ? (climb.statsAngle ?? angle) : angle,
          isMirror: false,
          tickUuid: null,
          sessionId: null,
        };
        if (seen.has(identity(project))) {
          continue;
        }
        seen.add(identity(project));
        rows.push({ project, heading: firstOnBoard ? board.name : undefined });
        firstOnBoard = false;
      }
      if (hasMore) {
        rows.push({ more: board.key, name: board.name });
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
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      keyExtractor={(item) => ('more' in item ? item.more : identity(item.project) + ':' + item.project.tickUuid)}
      ListHeaderComponent={
        <View style={styles.header}>
          {!query && !focused ? <RecordingHeader clip={clip} archive={archive} /> : null}
          <SearchField
            value={text}
            onChangeText={setText}
            placeholder={t('share.search')}
            clearAccessibilityLabel={common('mobile.a11y.clearSearch')}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </View>
      }
      ListEmptyComponent={!waiting ? <Text color={colors.secondaryLabel}>{empty}</Text> : undefined}
      ListFooterComponent={waiting ? <ActivityIndicator accessibilityLabel={t('share.loading')} /> : retry}
      renderItem={({ item }) =>
        'more' in item ? (
          <Button
            variant="text"
            title={t('share.more', { board: item.name })}
            onPress={() => search.showMore(item.more)}
          />
        ) : (
          <ClimbChoice
            choice={item}
            disabled={disabled}
            onPress={() => (item.project.tickUuid || item.repeat ? onChoose(item.project) : setManual(item.project))}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[5], paddingBottom: spacing[4] },
  recording: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  poster: { width: 76, height: 96, ...cardCorners },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  words: { flex: 1, gap: spacing[1] },
  list: { padding: spacing[5] },
  section: { marginTop: spacing[4], marginBottom: spacing[2] },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[2], minHeight: 64 },
  featured: {
    ...cardCorners,
    overflow: 'hidden',
    backgroundColor: colors.card,
    padding: spacing[4],
    paddingVertical: spacing[4],
    marginBottom: spacing[2],
  },
  action: {
    width: 40,
    height: 40,
    borderRadius: borderRadius.full,
    backgroundColor: colors.chromeFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.wash },
});
