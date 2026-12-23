import { memo, useCallback } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { directionsUrl, GYM_FINDER_COPY, copy as copyRef, type GymCardModel } from '@boardsesh/gym-finder';
import { Text } from '../Text';
import { CardActionRow } from '../CardActionRow';
import { Icon } from '../Icon';
import { ChromeIconButton } from '../ChromeIconButton';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { openExternalUrl } from '../../lib/open-url';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymBadge } from './GymBadge';
import { useGymMapPanelListProps } from './gym-map-panel-scroll';

type CardBoard = GymCardModel['boards'][number];

const keyExtractor = (board: CardBoard) => board.key;

export type GymPlaceCardViewProps = {
  model: GymCardModel;
  copy: GymFinderCopy;
  /** Boards that are fetched and can be picked: these show [Use]. */
  usableBoards: ReadonlySet<string>;
  onClose: () => void;
  onUse: (boardUuid: string) => void;
  onSeeGym: () => void;
  /** Called when the card shows "Run this gym? Claim it" and it is tapped. */
  onClaim: () => void;
  testID?: string;
};

/** One board: its line and where its setup came from, with [Use] trailing once the board is fetched. */
const PlaceCardBoard = memo(function PlaceCardBoard({
  label,
  provenance,
  useTitle,
  boardUuid,
  onUse,
}: {
  label: string;
  provenance: string;
  useTitle: string;
  /** Set when the board can be picked. */
  boardUuid: string | null;
  onUse: (boardUuid: string) => void;
}) {
  const { systemColors } = useTheme();
  const text = (
    <View>
      <Text variant="body">{label}</Text>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {provenance}
      </Text>
    </View>
  );
  if (!boardUuid) {
    return <View style={styles.boardRow}>{text}</View>;
  }
  return (
    <CardActionRow
      leading={text}
      leadingKey={`${label}|${provenance}`}
      primary={{
        title: useTitle,
        onPress: () => onUse(boardUuid),
        variant: 'tonal',
        size: 'small',
        accessibilityLabel: `${useTitle} ${label}`,
      }}
      style={styles.boardRow}
    />
  );
});

const directionsPlatform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';

/**
 * The selected gym (verdict §3, pick E1): who runs the listing, each board with
 * where its setup came from and [Use], Directions, See gym, the website, and
 * "Run this gym? Claim it" when you can. Actions sit trailing, primary last.
 * Never hours. Props only: `GymPlaceCard` reads the gym and its boards.
 *
 * The boards are the list (a gym can list many); everything above them is its
 * header and the website and claim rows its footer. It takes the panel's
 * scroll contract, so it scrolls and drags like the area list.
 */
export const GymPlaceCardView = memo(function GymPlaceCardView({
  model,
  copy,
  usableBoards,
  onClose,
  onUse,
  onSeeGym,
  onClaim,
  testID,
}: GymPlaceCardViewProps) {
  const { systemColors } = useTheme();
  const subtitle = copy.renderLine(model.subtitle);
  const listing = model.listing ? copy.render(model.listing) : '';
  const { directionsTo, website, name } = model;
  const openDirections = useCallback(() => {
    if (directionsTo) {
      void Linking.openURL(directionsUrl(directionsPlatform, directionsTo, name));
    }
  }, [directionsTo, name]);
  const openWebsite = useCallback(() => {
    if (website) {
      void openExternalUrl(website.url, 'gym-map-place-card');
    }
  }, [website]);
  const listProps = useGymMapPanelListProps();
  const useTitle = copy.render(copyRef(GYM_FINDER_COPY.action.use));
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<CardBoard>) => (
      <PlaceCardBoard
        label={copy.renderLine([{ text: item.line.label }, ...item.line.qualifiers])}
        provenance={copy.render(item.provenance)}
        useTitle={useTitle}
        boardUuid={item.boardUuid && usableBoards.has(item.boardUuid) ? item.boardUuid : null}
        onUse={onUse}
      />
    ),
    [copy, useTitle, usableBoards, onUse],
  );
  const header = (
    <View style={styles.section}>
      <View style={styles.header}>
        <GymBadge letters={model.letters} family={model.family} logoUrl={model.logoUrl} size={48} />
        <View style={styles.headerText}>
          <Text variant="title3" emphasized accessibilityRole="header">
            {model.name}
          </Text>
          {subtitle ? (
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        <ChromeIconButton
          icon="close"
          appearance="filled"
          onPress={onClose}
          accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.card.close))}
          testID="gym-place-card-close"
        />
      </View>
      <CardActionRow
        leading={
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {listing}
          </Text>
        }
        leadingKey={listing}
        // Directions before See gym: primary last. No Directions to an approximate pin.
        secondary={
          directionsTo
            ? {
                title: copy.render(copyRef(GYM_FINDER_COPY.action.directions)),
                onPress: openDirections,
                variant: 'tonal',
              }
            : undefined
        }
        primary={{ title: copy.render(copyRef(GYM_FINDER_COPY.action.seeGym)), onPress: onSeeGym }}
      />
      {model.approximateNotice ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {copy.render(model.approximateNotice)}
        </Text>
      ) : null}
      <Text variant="headline" accessibilityRole="header" style={styles.boardsHeading}>
        {copy.render(model.boardsHeading)}
      </Text>
    </View>
  );
  const footer = (
    <View style={[styles.section, styles.footer]}>
      {model.boardsNotice ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {copy.render(model.boardsNotice)}
        </Text>
      ) : null}
      {website ? (
        <PressableSurface onPress={openWebsite} accessibilityRole="link" style={styles.linkRow}>
          <Text variant="body">{copy.render(copyRef(GYM_FINDER_COPY.card.website))}</Text>
          <Text variant="body" color={systemColors.accent} numberOfLines={1} style={styles.flex}>
            {website.label}
          </Text>
        </PressableSurface>
      ) : null}
      {model.claim ? (
        <PressableSurface onPress={onClaim} accessibilityRole="button" style={styles.linkRow}>
          <Text variant="body" style={styles.flex}>
            {copy.render(model.claim)}
          </Text>
          <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
        </PressableSurface>
      ) : null}
    </View>
  );
  return (
    <FlashList
      data={model.boards}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      // [Use] appears once the boards are fetched, on the same rows.
      extraData={usableBoards}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      contentContainerStyle={styles.card}
      testID={testID}
      {...listProps}
    />
  );
});

const styles = StyleSheet.create({
  card: {
    paddingTop: spacing[2],
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
  },
  section: {
    gap: spacing[2],
  },
  footer: {
    marginTop: spacing[2],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  flex: {
    flex: 1,
  },
  boardsHeading: {
    marginTop: spacing[2],
  },
  boardRow: {
    paddingVertical: spacing[1],
    marginTop: spacing[2],
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
  },
});
