import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { Button } from '../Button';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { InsetGroupedList } from '../InsetGroupedList';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import {
  joinLayoutNames,
  type DiscoverLadder,
  type DiscoverWidenRow,
  type LayoutNameJoiner,
} from '../../lib/discover/discover-ladder';
import type { DiscoverScopeWidth } from '../../lib/discover/discover-scope';

export type DiscoverScopeLadderProps = {
  ladder: DiscoverLadder;
  /** The board type's name, "MoonBoard". */
  brandLabel: string;
  /** MoonBoard climbers say "sets" (2016, 2024); everyone else's are layouts. */
  boardTypeIsMoonBoard: boolean;
  /** Names a layout id of the active board type ("MoonBoard 2016"). */
  layoutName: (layoutId: number) => string;
  /** Widens the scope capsule; never changes the active board. */
  onWiden: (width: DiscoverScopeWidth) => void;
  /** Opens the climber's own playlists, where they choose what to share. Nothing flips here. */
  onMakePublic: () => void;
  /**
   * "Made by Boardsesh for {layout}": the hub's Boardsesh shelf, which owns its
   * query. The first rung, above the count line.
   */
  madeByBoardseshShelf?: ReactNode;
  /** "Setters on {layout}": the hub's setter shelf, which owns its query. */
  settersShelf?: ReactNode;
};

function RowGlyph({ name }: { name: 'boards' | 'discover' }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.glyph}>
      <Icon name={name} size={24} color={systemColors.secondaryLabel} />
    </View>
  );
}

/**
 * What Discover shows when the climber's board has few public playlists
 * (#8387): the playlists Boardsesh builds for it, how many public ones there are, their own private ones with Make public, wider
 * scopes to try, and the setters on the board.
 */
export const DiscoverScopeLadder = memo(function DiscoverScopeLadder({
  ladder,
  brandLabel,
  boardTypeIsMoonBoard,
  layoutName,
  onWiden,
  onMakePublic,
  madeByBoardseshShelf,
  settersShelf,
}: DiscoverScopeLadderProps) {
  const { t } = useTranslation('playlists');
  const joinNames = useCallback<LayoutNameJoiner>(
    (kind, first, second) =>
      kind === 'pair'
        ? t('library.ladder.layoutPair', { first, second })
        : t('library.ladder.layoutSeries', { first, second }),
    [t],
  );
  const boardsGlyph = useMemo(() => <RowGlyph name="boards" />, []);
  const everyBoardGlyph = useMemo(() => <RowGlyph name="discover" />, []);

  const widenRow = (row: DiscoverWidenRow) => {
    if (row.target === 'all') {
      return (
        <ArtRow
          key="all"
          art={everyBoardGlyph}
          artSize="regular"
          title={t('library.ladder.allBoardsTitle')}
          subtitle={t('library.ladder.allBoardsSubtitle')}
          accessory="chevron"
          onPress={() => onWiden('all')}
        />
      );
    }
    const names = row.layoutIds.map(layoutName);
    const layouts = joinLayoutNames(names, row.moreLayouts > 0, joinNames);
    const subtitle =
      row.moreLayouts > 0
        ? t('library.ladder.otherLayoutsMore', { layouts, count: row.moreLayouts })
        : names.length > 0
          ? t('library.ladder.otherLayouts', { layouts })
          : t('library.ladder.otherLayoutsAny', { brand: brandLabel });
    return (
      <ArtRow
        key="brand"
        art={boardsGlyph}
        artSize="regular"
        title={
          boardTypeIsMoonBoard
            ? t('library.ladder.otherSetsTitle', { brand: brandLabel })
            : t('library.ladder.otherLayoutsTitle', { brand: brandLabel })
        }
        subtitle={subtitle}
        accessory="chevron"
        onPress={() => onWiden('brand')}
      />
    );
  };

  return (
    <View style={styles.ladder} testID="discover-scope-ladder">
      {madeByBoardseshShelf}
      <Text tone="secondary" variant="subheadline" style={styles.note}>
        {ladder.count === 0 ? t('library.ladder.noneHere') : t('library.ladder.countHere', { count: ladder.count })}
      </Text>
      {ladder.privatePlaylistCount > 0 ? (
        <View style={styles.block}>
          <Card>
            <View style={styles.privateCard}>
              <View style={styles.privateText}>
                <Text emphasized variant="headline">
                  {t('library.ladder.privateTitle', { count: ladder.privatePlaylistCount })}
                </Text>
                <Text tone="secondary" variant="subheadline">
                  {t('library.ladder.privateBody')}
                </Text>
              </View>
              <Button title={t('library.ladder.makePublic')} variant="outlined" size="small" onPress={onMakePublic} />
            </View>
          </Card>
        </View>
      ) : null}
      {ladder.widen.length > 0 ? (
        <View style={styles.section}>
          <SectionHeader title={t('library.ladder.widenTitle')} />
          <View style={styles.block}>
            <InsetGroupedList>{ladder.widen.map(widenRow)}</InsetGroupedList>
          </View>
        </View>
      ) : null}
      {settersShelf}
    </View>
  );
});

const styles = StyleSheet.create({
  ladder: { marginBottom: spacing[2] },
  note: { paddingHorizontal: spacing[4], paddingBottom: spacing[3] },
  section: { marginTop: spacing[2] },
  block: { paddingHorizontal: spacing[4], marginBottom: spacing[3] },
  // The Card brings its own 16pt padding.
  privateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  privateText: { flex: 1, minWidth: 0, gap: spacing[1] },
  glyph: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
