// One history row in its month's inset grouped card, drawn cell by cell
// (InsetGroupedCell) so the list stays virtualized. A revoked row reads
// "Taken back" in a neutral pill and shows a dash, never a strikethrough.

import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS } from '../art-slot';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Icon } from '../Icon';
import { InsetGroupedCell } from '../InsetGroupedCell';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import type { ContributionRowArt, ContributionRowModel } from './contribution-row-model';
import type { ContributionCardPosition } from './contributions-view-model';

const THUMBNAIL_SIZE = ART_SLOTS.compact;
const GLYPH_TILE = ART_SLOTS.compact.width;

export type ContributionGroupRowProps = {
  row: ContributionRowModel;
  position: ContributionCardPosition;
  onOpen?: (row: ContributionRowModel) => void;
  /** Stories report each painted climb so a capture waits for the art. */
  onArtDisplayed?: (climbUuid: string) => void;
  /** Draws the trailing points; defaults to `ContributionPoints` (a dash on a revoked row). */
  renderPoints?: (row: ContributionRowModel) => ReactNode;
};

export const ContributionGroupRow = memo(function ContributionGroupRow({
  row,
  position,
  onOpen,
  onArtDisplayed,
  renderPoints = renderShippedPoints,
}: ContributionGroupRowProps) {
  const art = useMemo(
    () => <ContributionRowArtView art={row.art} onArtDisplayed={onArtDisplayed} />,
    [row.art, onArtDisplayed],
  );
  const handlePress = useCallback(() => onOpen?.(row), [onOpen, row]);
  const points = useMemo(
    () => (
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {renderPoints(row)}
      </View>
    ),
    [renderPoints, row],
  );
  const status = useMemo(
    () => (row.takenBackLabel ? <StatusPill label={row.takenBackLabel} tone="neutral" /> : undefined),
    [row.takenBackLabel],
  );
  return (
    <InsetGroupedCell position={position} separatorInset="compact">
      <ArtRow
        art={art}
        artSize="compact"
        title={row.title}
        subtitle={row.subtitle ?? undefined}
        status={status}
        // The label already says the points, so the number is hidden from screen readers.
        accessory={points}
        onPress={row.open && onOpen ? handlePress : undefined}
        accessibilityLabel={row.accessibilityLabel}
        testID={`contribution-row-${row.key}`}
      />
    </InsetGroupedCell>
  );
});

function renderShippedPoints(row: ContributionRowModel) {
  return <ContributionPoints label={row.pointsLabel} />;
}

/** The trailing number, in label colour and tabular figures so a column of them lines up. */
export function ContributionPoints({ label }: { label: string }) {
  const { systemColors } = useTheme();
  return (
    <Text variant="body" emphasized color={systemColors.label} style={styles.points}>
      {label}
    </Text>
  );
}

const ContributionRowArtView = memo(function ContributionRowArtView({
  art,
  onArtDisplayed,
}: {
  art: ContributionRowArt;
  onArtDisplayed?: (climbUuid: string) => void;
}) {
  const { systemColors } = useTheme();
  const climbUuid = art.kind === 'climb' ? art.climbUuid : null;
  const handleDisplayed = useCallback(() => {
    if (climbUuid) {
      onArtDisplayed?.(climbUuid);
    }
  }, [climbUuid, onArtDisplayed]);
  if (art.kind === 'climb') {
    return (
      <ClimbListThumbnail
        climbUuid={art.climbUuid}
        frames={art.frames}
        boardName={art.boardConfig.boardName}
        layoutId={art.boardConfig.layoutId}
        sizeId={art.boardConfig.sizeId}
        setIds={art.boardConfig.setIds.join(',')}
        size={THUMBNAIL_SIZE}
        onArtDisplayed={handleDisplayed}
      />
    );
  }
  return (
    <View style={[styles.glyphTile, { backgroundColor: systemColors.tertiaryFill }]}>
      <Icon name={art.icon} size={18} color={systemColors.secondaryLabel} />
    </View>
  );
});

const styles = StyleSheet.create({
  glyphTile: {
    width: GLYPH_TILE,
    height: GLYPH_TILE,
    borderRadius: borderRadius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  points: { fontVariant: ['tabular-nums'] },
});
