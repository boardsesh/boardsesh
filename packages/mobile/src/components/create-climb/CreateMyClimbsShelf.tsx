import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { MyClimbsShelfBody } from '@boardsesh/create-climb-react';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS } from '../art-slot';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ActivityIndicator } from '../ActivityIndicator';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { creatorDraftRowBoard } from './creator-draft-board';
import type { CreatorMyClimbs, CreatorMyClimbsEntry } from './use-creator-my-climbs';

type CreateMyClimbsShelfProps = {
  shelf: CreatorMyClimbs;
  /** The board open in the editor: a draft that fits it is drawn on it. */
  editorBoard: BoardConfig;
  onOpenDraft: (entry: CreatorMyClimbsEntry) => void;
  onSeeAll: () => void;
  /** The collapsed row's height, which the board's budget keeps on screen. */
  onRowHeight: (height: number) => void;
  /** A tap on the row, with the state it moved to. */
  onToggled: (expanded: boolean) => void;
  /** The whole shelf's layout, so an open can scroll it into view. */
  onLayout: (event: LayoutChangeEvent) => void;
};

/**
 * "My climbs" under the creator's tools, beside the board and never over it.
 * Closed it is one row with the draft count; open it lists the climber's most
 * recent drafts from every board (a tap opens one) and ends on "See all in My
 * climbs". The page scrolls only while it is open.
 */
export function CreateMyClimbsShelf({
  shelf,
  editorBoard,
  onOpenDraft,
  onSeeAll,
  onRowHeight,
  onToggled,
  onLayout,
}: CreateMyClimbsShelfProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const { expanded, toggle, draftCount } = shelf;
  const title = useMyClimbsTitle(draftCount);

  const handleToggle = useCallback(() => {
    toggle();
    onToggled(!expanded);
  }, [toggle, onToggled, expanded]);
  const measureRow = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      if (height > 0) {
        onRowHeight(height);
      }
    },
    [onRowHeight],
  );

  return (
    <View style={styles.shelf} onLayout={onLayout} testID="create-my-climbs">
      <PressableSurface
        onPress={handleToggle}
        onLayout={measureRow}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        feedback="opacity"
        style={styles.row}
        testID="create-my-climbs-toggle"
      >
        <Text variant="subheadline" emphasized style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Icon name={expanded ? 'chevron.up' : 'chevron.down'} size={14} color={systemColors.secondaryLabel} />
      </PressableSurface>
      {expanded ? (
        <View style={styles.body}>
          <InsetGroupedList separatorInset="compact" testID="create-my-climbs-list">
            {shelf.entries.map((entry) => (
              <ShelfDraftRow key={entry.key} entry={entry} editorBoard={editorBoard} onOpen={onOpenDraft} />
            ))}
            {shelf.body.kind === 'rows' ? null : <ShelfBodyLine key="body" body={shelf.body} />}
            <PressableSurface
              key="see-all"
              onPress={onSeeAll}
              accessibilityRole="button"
              feedback="opacity"
              style={insetGroupedRowStyles.row}
              testID="create-my-climbs-see-all"
            >
              <Text variant="body" color={systemColors.accent} style={styles.rowTitle} numberOfLines={1}>
                {t('mobile.create.wizard.myClimbs.seeAll')}
              </Text>
              <NavigationChevron size={14} />
            </PressableSurface>
          </InsetGroupedList>
        </View>
      ) : null}
    </View>
  );
}

/** "My climbs", or "My climbs · 3 drafts" once the count is known. */
function useMyClimbsTitle(draftCount: number | null): string {
  const { t } = useTranslation('climbs');
  return draftCount === null
    ? t('mobile.create.wizard.myClimbs.title')
    : t('mobile.create.wizard.myClimbs.titleWithDrafts', { count: draftCount });
}

/**
 * "My climbs · 3 drafts" in the action bar's status line, for a screen too
 * short to keep the closed row under the board (a route on a small phone). A
 * tap opens the shelf below and scrolls to it.
 */
export const CreateMyClimbsStatusLine = memo(function CreateMyClimbsStatusLine({
  draftCount,
  onPress,
}: {
  draftCount: number | null;
  onPress: () => void;
}) {
  const { systemColors } = useTheme();
  const title = useMyClimbsTitle(draftCount);
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      feedback="opacity"
      hitSlop={{ top: 6, bottom: 6 }}
      style={styles.statusLine}
      testID="create-my-climbs-status-line"
    >
      <Text variant="subheadline" color={systemColors.accent} numberOfLines={1} style={styles.statusLineText}>
        {title}
      </Text>
      <Icon name="chevron.down" size={12} color={systemColors.accent} />
    </PressableSurface>
  );
});

/**
 * The line under the rows when they don't say it all: still loading, nothing
 * yet, or why the account's drafts can't load (this phone's own copies still
 * list above it).
 */
const ShelfBodyLine = memo(function ShelfBodyLine({ body }: { body: MyClimbsShelfBody }) {
  const { t } = useTranslation('climbs');
  let line: string | null = null;
  switch (body.kind) {
    case 'loading':
      return (
        <View style={[insetGroupedRowStyles.row, styles.centredLine]} testID="create-my-climbs-loading">
          <ActivityIndicator size="small" accessibilityLabel={t('mobile.create.wizard.myClimbs.loading')} />
        </View>
      );
    case 'empty':
      line = t('mobile.create.wizard.myClimbs.empty');
      break;
    case 'blocked':
      switch (body.reason) {
        case 'offline':
          line = t('mobile.create.wizard.myClimbs.offline');
          break;
        case 'offline_mode':
          line = t('mobile.create.wizard.myClimbs.offlineMode');
          break;
        case 'backend_unreachable':
          line = t('mobile.create.wizard.myClimbs.serverDown');
          break;
        case 'error':
          line = t('mobile.create.wizard.myClimbs.loadFailed');
          break;
      }
      break;
    case 'rows':
      return null;
  }
  return (
    <View style={insetGroupedRowStyles.row} testID={`create-my-climbs-line-${body.kind}`}>
      <Text variant="subheadline" tone="secondary" style={styles.rowTitle}>
        {line}
      </Text>
    </View>
  );
});

const ShelfDraftRow = memo(function ShelfDraftRow({
  entry,
  editorBoard,
  onOpen,
}: {
  entry: CreatorMyClimbsEntry;
  editorBoard: BoardConfig;
  onOpen: (entry: CreatorMyClimbsEntry) => void;
}) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onOpen(entry), [entry, onOpen]);

  const rowBoard = useMemo(
    () => (entry.kind === 'account' ? creatorDraftRowBoard(entry.climb, editorBoard) : null),
    [entry, editorBoard],
  );
  const art = useMemo(
    () =>
      entry.kind === 'account' && rowBoard ? (
        <ClimbListThumbnail
          climbUuid={entry.climb.uuid}
          frames={entry.climb.frames ?? ''}
          boardName={rowBoard.boardName as BoardName}
          layoutId={rowBoard.layoutId}
          sizeId={rowBoard.sizeId}
          setIds={rowBoard.setIds}
          size={ART_SLOTS.compact}
        />
      ) : (
        <View style={[styles.phoneArt, { backgroundColor: systemColors.fill }]}>
          <Icon name="edit" size={18} color={systemColors.secondaryLabel} />
        </View>
      ),
    [entry, rowBoard, systemColors.fill, systemColors.secondaryLabel],
  );

  const name = entry.kind === 'account' ? entry.climb.name : entry.draft.draft.name;
  const title = name.trim() || t('createClimbForm.draftBadge');
  const subtitle =
    entry.kind === 'account'
      ? [
          formatBoardDisplayName(entry.climb.boardType ?? editorBoard.boardName),
          formatRelativeTime(entry.climb.updated_at ?? entry.climb.created_at),
        ]
          .filter((part) => part.length > 0)
          .join(' · ')
      : [
          t('mobile.create.wizard.myClimbs.onPhone'),
          formatBoardDisplayName(entry.draft.board.boardName),
          t('mobile.create.wizard.subtitle.angle', { angle: entry.draft.board.angle }),
        ].join(' · ');

  return (
    <ArtRow
      testID={`create-my-climbs-row-${entry.key}`}
      art={art}
      artSize="compact"
      title={title}
      subtitle={subtitle}
      onPress={handlePress}
    />
  );
});

const styles = StyleSheet.create({
  shelf: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
  },
  rowTitle: {
    flex: 1,
    minWidth: 0,
  },
  body: {
    paddingTop: spacing[1],
  },
  statusLine: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    minHeight: 32,
    maxWidth: '100%',
  },
  statusLineText: {
    flexShrink: 1,
  },
  centredLine: {
    justifyContent: 'center',
  },
  phoneArt: {
    width: ART_SLOTS.compact.width,
    height: ART_SLOTS.compact.height,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
