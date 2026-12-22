import { memo, useCallback } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import {
  directionsUrl,
  GYM_FINDER_COPY,
  copy as copyRef,
  type FinderGym,
  type GymModelContext,
} from '@boardsesh/gym-finder';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { CardActionRow } from '../CardActionRow';
import { Icon } from '../Icon';
import { ChromeIconButton } from '../ChromeIconButton';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { openExternalUrl } from '../../lib/open-url';
import { useGymPlaceCard } from '../../lib/gym-map/use-gym-place-card';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymBadge } from './GymBadge';

export type GymPlaceCardProps = {
  gym: FinderGym;
  context: GymModelContext;
  copy: GymFinderCopy;
  onClose: () => void;
  onUse: (board: UserBoard) => void;
  /** The gym page, by uuid once read, else by slug (the route takes either). */
  onSeeGym: (gymRef: string) => void;
  onClaim: (gym: Gym) => void;
};

/** One board: its line and where its setup came from, with [Use] trailing once the board is fetched. */
const PlaceCardBoard = memo(function PlaceCardBoard({
  label,
  provenance,
  useTitle,
  board,
  onUse,
}: {
  label: string;
  provenance: string;
  useTitle: string;
  board: UserBoard | undefined;
  onUse: (board: UserBoard) => void;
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
  if (!board) {
    return <View style={styles.boardRow}>{text}</View>;
  }
  return (
    <CardActionRow
      leading={text}
      leadingKey={`${label}|${provenance}`}
      primary={{
        title: useTitle,
        onPress: () => onUse(board),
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
 * Never hours.
 */
export const GymPlaceCard = memo(function GymPlaceCard({
  gym,
  context,
  copy,
  onClose,
  onUse,
  onSeeGym,
  onClaim,
}: GymPlaceCardProps) {
  const { systemColors } = useTheme();
  const { model, detail, boardsByUuid } = useGymPlaceCard(gym, context);
  const subtitle = copy.renderLine(model.subtitle);
  const listing = model.listing ? copy.render(model.listing) : '';
  const { directionsTo, website } = model;
  const openDirections = useCallback(() => {
    if (directionsTo) {
      void Linking.openURL(directionsUrl(directionsPlatform, directionsTo, gym.name));
    }
  }, [directionsTo, gym.name]);
  const seeGym = useCallback(() => onSeeGym(detail?.uuid ?? gym.slug), [onSeeGym, detail?.uuid, gym.slug]);
  const openWebsite = useCallback(() => {
    if (website) {
      void openExternalUrl(website.url, 'gym-map-place-card');
    }
  }, [website]);
  const claim = useCallback(() => {
    if (detail) {
      onClaim(detail);
    }
  }, [detail, onClaim]);
  return (
    <View style={styles.card} testID={`gym-place-card-${gym.slug}`}>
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
        primary={{ title: copy.render(copyRef(GYM_FINDER_COPY.action.seeGym)), onPress: seeGym }}
      />
      {model.approximateNotice ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {copy.render(model.approximateNotice)}
        </Text>
      ) : null}
      <Text variant="headline" accessibilityRole="header" style={styles.boardsHeading}>
        {copy.render(model.boardsHeading)}
      </Text>
      {model.boards.map((board) => (
        <PlaceCardBoard
          key={board.key}
          label={copy.renderLine([{ text: board.line.label }, ...board.line.qualifiers])}
          provenance={copy.render(board.provenance)}
          useTitle={copy.render(copyRef(GYM_FINDER_COPY.action.use))}
          board={board.boardUuid ? boardsByUuid.get(board.boardUuid) : undefined}
          onUse={onUse}
        />
      ))}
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
        <PressableSurface onPress={claim} accessibilityRole="button" style={styles.linkRow}>
          <Text variant="body" style={styles.flex}>
            {copy.render(model.claim)}
          </Text>
          <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
        </PressableSurface>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
    gap: spacing[2],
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
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
  },
});
