import { getBoardCapabilities } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import type { AttemptProject } from '../../lib/attempts/types';
import type { ReviewCandidate, ReviewMatch } from '../../lib/attempts/use-review-matches';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { spacing, borderRadius } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { ReviewAngle } from './ReviewAngle';
import { SearchField } from '../SearchField';
import { Text } from '../Text';
import { useBoardSearches } from '../share-video/use-board-searches';
import { useSearchedBoards } from '../share-video/use-searched-boards';
import { storyColors as colors } from '../story-player/story-palette';

type Choice = {
  project: AttemptProject | null;
  evidence?: ReviewCandidate;
  caption?: string;
  onPress: () => void;
  disabled: boolean;
};

export function ReviewProject({ project, evidence, caption, onPress, disabled }: Choice) {
  const { t, i18n } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const time = getCachedDateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const title = project ? project.climbName || session('detail.unknownClimb') : t('bulk.choose');
  const board =
    project &&
    t('share.board', { board: getLayoutDisplayName(project.boardName, project.layoutId), angle: project.angle });
  const identity = [board, project?.isMirror && t('attempts.mirror')].filter(Boolean).join(' · ');
  const timing = [
    evidence?.wallAt && t('bulk.wall', { time: time.format(evidence.wallAt) }),
    evidence?.tickAt
      ? t('bulk.logged', { time: time.format(evidence.tickAt) })
      : project?.tickUuid && t('attempts.linked'),
  ]
    .filter(Boolean)
    .join(' · ');
  const detail = [identity, timing].filter(Boolean).join('\n');
  return (
    <PressableSurface
      disabled={disabled}
      style={styles.choice}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[caption, title, detail].filter(Boolean).join(', ')}
    >
      <View style={styles.words}>
        {caption ? (
          <Text variant="footnote" color={colors.accent}>
            {caption}
          </Text>
        ) : null}
        <Text variant="headline" color={project ? colors.label : colors.accent}>
          {title}
        </Text>
        {detail ? (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron.right" color={colors.secondaryLabel} size={18} />
    </PressableSurface>
  );
}

type Props = {
  manual?: AttemptProject;
  setManual: (project?: AttemptProject) => void;
  match?: ReviewMatch;
  recent: readonly ReviewCandidate[];
  previous?: AttemptProject | null;
  onChoose: (project: AttemptProject) => void;
  disabled: boolean;
};

type Row =
  | { project: AttemptProject; evidence?: ReviewCandidate; caption?: string; repeat?: boolean }
  | { more: string; name: string };

export function ReviewChoice({ manual, setManual, match, recent, previous, onChoose, disabled }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { effectiveOffline } = useConnectivity();
  const roster = useSearchedBoards(effectiveOffline);
  const [text, setText] = useState('');
  const { debouncedSearchQuery: name, searchIsDebouncing, canUseSearchQuery } = useDebouncedSearchQuery(text);
  const search = useBoardSearches(roster.boards, name);
  const rows: Row[] = [];
  const seen = new Set<string>();
  const identity = ({ boardName, layoutId, climbUuid, angle, isMirror }: AttemptProject) =>
    JSON.stringify([boardName, layoutId, climbUuid, angle, isMirror]);
  if (!text.trim()) {
    for (const evidence of match?.candidates ?? []) {
      const key = identity(evidence.project);
      if (!evidence.project.tickUuid && seen.has(key)) {
        continue;
      }
      seen.add(key);
      rows.push({
        project: evidence.project,
        evidence,
        caption: evidence === match?.suggested ? t('bulk.suggested') : t('share.closest'),
      });
    }
    // Repeating a climb isn't evidence for repeating the previous video's exact tick or session.
    if (previous && !seen.has(identity(previous))) {
      seen.add(identity(previous));
      rows.push({ project: { ...previous, tickUuid: null, sessionId: null }, caption: t('bulk.same'), repeat: true });
    }
  }
  const query = text.trim().toLocaleLowerCase();
  const known = recent.filter(
    ({ project }) => !seen.has(identity(project)) && project.climbName.toLocaleLowerCase().includes(query),
  );
  known.forEach(({ project }, index) => rows.push({ project, caption: index === 0 ? t('bulk.recent') : undefined }));
  const pending = searchIsDebouncing;
  if (canUseSearchQuery) {
    for (const { board, climbs, hasMore } of search.results) {
      const { boardName, layoutId, angle } = board.config;
      for (const climb of climbs) {
        rows.push({
          project: {
            climbName: climb.name ?? '',
            climbUuid: climb.uuid,
            boardName,
            layoutId,
            angle: getBoardCapabilities(boardName).angleBoundClimbs ? (climb.statsAngle ?? angle) : angle,
            isMirror: false,
            tickUuid: null,
            sessionId: null,
          },
        });
      }
      if (hasMore) {
        rows.push({ more: board.key, name: board.name });
      }
    }
  }
  const waiting = pending || search.isSearching || roster.isLoading;
  if (manual) {
    return <ReviewAngle project={manual} onChoose={onChoose} cancel={() => setManual(undefined)} disabled={disabled} />;
  }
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
    <>
      <View style={styles.search}>
        <SearchField
          value={text}
          onChangeText={setText}
          placeholder={t('share.search')}
          clearAccessibilityLabel={common('mobile.a11y.clearSearch')}
        />
      </View>
      <FlatList
        data={rows}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        keyExtractor={(_, index) => String(index)}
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
            <ReviewProject
              {...item}
              disabled={disabled}
              onPress={() => (item.project.tickUuid || item.repeat ? onChoose(item.project) : setManual(item.project))}
            />
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  words: { flex: 1, gap: spacing[1] },
  search: { paddingHorizontal: spacing[4] },
  list: { gap: spacing[2], padding: spacing[4] },
  choice: {
    backgroundColor: colors.card,
    borderRadius: borderRadius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    minHeight: 56,
  },
});
