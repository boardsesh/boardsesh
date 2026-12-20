import { memo, useCallback, useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { monogramHueIndexes } from '@boardsesh/velvet-tokens';
import { setterAvatarUrls, type SetterAvatarEntry } from '../../lib/discover/setter-avatars';
import { Avatar } from '../Avatar';
import { ActivityIndicator } from '../ActivityIndicator';
import { PressableSurface } from '../PressableSurface';
import { ShelfSection } from '../ShelfHeader';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';

/** A setter's circle (#8387: 76pt, 4.2 on a phone). */
export const SETTER_CIRCLE = 76;
/**
 * A setter's cell: wider than the circle, so a name like "briancarlson" fits,
 * 4pt apart, which keeps the 92pt pitch of 76pt circles 16pt apart (round 3).
 */
const SETTER_CELL = 88;
const SETTER_CELL_GAP = 4;
/** A name shrinks this far to fit its cell before it is shortened. */
const NAME_MIN_SCALE = 0.85;

export type DiscoverSetter = { username: string; climbCount: number };

type SetterCircleCardProps = {
  username: string;
  countLabel: string;
  /** The monogram's hue, from `monogramHueIndexes`, so neighbours never share a colour. */
  monogramHueIndex: number;
  /** The setter's Boardsesh photo, when they have one; the monogram shows until it loads. */
  avatarUrl?: string;
  onOpen: (username: string) => void;
};

/** A setter reads as a person: their photo or a monogram circle, their name and how many climbs they set. */
export const SetterCircleCard = memo(function SetterCircleCard({
  username,
  countLabel,
  monogramHueIndex,
  avatarUrl,
  onOpen,
}: SetterCircleCardProps) {
  const handlePress = useCallback(() => {
    hapticLight();
    onOpen(username);
  }, [onOpen, username]);
  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${username}, ${countLabel}`}
      style={styles.setter}
    >
      <View style={styles.circle}>
        <Avatar
          uri={avatarUrl}
          name={username}
          size={SETTER_CIRCLE}
          fallback="monogram"
          monogramHueIndex={monogramHueIndex}
        />
      </View>
      <Text
        variant="footnote"
        emphasized
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={NAME_MIN_SCALE}
        style={styles.centered}
      >
        {username}
      </Text>
      <Text variant="caption1" tone="secondary" numberOfLines={1} style={styles.centered}>
        {countLabel}
      </Text>
    </PressableSurface>
  );
});

export type DiscoverSetterShelfProps = {
  title: string;
  setters: readonly DiscoverSetter[];
  loading: boolean;
  /** "8 climbs". */
  countLabel: (climbCount: number) => string;
  /**
   * `setterAvatars` for these names, once it answers. A name it leaves out keeps
   * its monogram; offline or on error the row is all monograms, with no error.
   */
  avatars?: readonly SetterAvatarEntry[];
  onOpen: (username: string) => void;
};

/**
 * "Setters on Kilter Original" (#8387): a short, bounded row (the hub asks for
 * a dozen at most), so a plain horizontal ScrollView, not a recycling list.
 */
export function DiscoverSetterShelf({
  title,
  setters,
  loading,
  countLabel,
  avatars,
  onOpen,
}: DiscoverSetterShelfProps) {
  const hueIndexes = useMemo(() => monogramHueIndexes(setters.map((setter) => setter.username)), [setters]);
  // One lookup for the row, so a circle reads its photo in O(1).
  const avatarUrls = useMemo(() => setterAvatarUrls(avatars), [avatars]);
  return (
    <ShelfSection title={title} testID="discover-setters">
      {loading && setters.length === 0 ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" />
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {setters.map((setter, index) => (
            <SetterCircleCard
              key={setter.username}
              username={setter.username}
              countLabel={countLabel(setter.climbCount)}
              monogramHueIndex={hueIndexes[index]}
              avatarUrl={avatarUrls.get(setter.username)}
              onOpen={onOpen}
            />
          ))}
        </ScrollView>
      )}
    </ShelfSection>
  );
}

const styles = StyleSheet.create({
  // The first circle's edge sits on the 16pt gutter: the cell is 6pt wider each side.
  row: { paddingHorizontal: spacing[4] - (SETTER_CELL - SETTER_CIRCLE) / 2, gap: SETTER_CELL_GAP },
  setter: { width: SETTER_CELL, alignItems: 'center', gap: 2 },
  circle: { marginBottom: spacing[1] },
  centered: { textAlign: 'center', alignSelf: 'stretch' },
  loading: { height: SETTER_CIRCLE + 40, alignItems: 'center', justifyContent: 'center' },
});
