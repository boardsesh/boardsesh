// One history row in its month's inset grouped card. The card is drawn cell by
// cell so the list stays virtualized: `position` rounds the first and last
// row's corners and keeps the hairline off the last one. A revoked row reads
// "Taken back" in a neutral pill and shows a dash, never a strikethrough.

import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS, artRowTextStart } from '../art-slot';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Icon } from '../Icon';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import type { ContributionCardPosition, ContributionRowArt, ContributionRowModel } from './contributions-view-model';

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
    <ContributionCardCell position={position}>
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
    </ContributionCardCell>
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

/** A row's slice of its month's card: corners on the first and last, a hairline between. */
function ContributionCardCell({ position, children }: { position: ContributionCardPosition; children: ReactNode }) {
  const { systemColors } = useTheme();
  const top = position === 'first' || position === 'only';
  const bottom = position === 'last' || position === 'only';
  return (
    <View style={styles.gutter}>
      <View
        style={[
          styles.cell,
          { backgroundColor: systemColors.secondaryGroupedBackground },
          top && styles.top,
          bottom && styles.bottom,
        ]}
      >
        {children}
        {bottom ? null : <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: spacing[4] },
  cell: { overflow: 'hidden', borderCurve: cardCorners.borderCurve },
  top: { borderTopLeftRadius: cardCorners.borderRadius, borderTopRightRadius: cardCorners.borderRadius },
  bottom: { borderBottomLeftRadius: cardCorners.borderRadius, borderBottomRightRadius: cardCorners.borderRadius },
  separator: { height: StyleSheet.hairlineWidth, marginStart: artRowTextStart('compact') },
  glyphTile: {
    width: GLYPH_TILE,
    height: GLYPH_TILE,
    borderRadius: borderRadius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  points: { fontVariant: ['tabular-nums'] },
});
