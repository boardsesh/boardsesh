import { memo, useCallback } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Avatar } from '../Avatar';
import { ActivityIndicator } from '../ActivityIndicator';
import { PressableSurface } from '../PressableSurface';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';

/** A setter's circle (#8387: 76pt, 4.2 on a phone, 16pt apart). */
export const SETTER_CIRCLE = 76;

export type DiscoverSetter = { username: string; climbCount: number };

type SetterCircleCardProps = {
  username: string;
  countLabel: string;
  onOpen: (username: string) => void;
};

/** A setter reads as a person: a circle with their initials, their name and how many climbs they set. */
export const SetterCircleCard = memo(function SetterCircleCard({
  username,
  countLabel,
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
        <Avatar name={username} size={SETTER_CIRCLE} />
      </View>
      <Text variant="footnote" emphasized numberOfLines={1} style={styles.centered}>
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
  onOpen: (username: string) => void;
};

/**
 * "Setters on Kilter Original" (#8387): a short, bounded row (the hub asks for
 * a dozen at most), so a plain horizontal ScrollView, not a recycling list.
 */
export function DiscoverSetterShelf({ title, setters, loading, countLabel, onOpen }: DiscoverSetterShelfProps) {
  return (
    <View style={styles.section} testID="discover-setters">
      <SectionHeader title={title} />
      {loading && setters.length === 0 ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" />
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {setters.map((setter) => (
            <SetterCircleCard
              key={setter.username}
              username={setter.username}
              countLabel={countLabel(setter.climbCount)}
              onOpen={onOpen}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: spacing[2] },
  row: { paddingHorizontal: spacing[4], gap: spacing[4] },
  setter: { width: SETTER_CIRCLE, alignItems: 'center', gap: 2 },
  circle: { marginBottom: spacing[1] },
  centered: { textAlign: 'center', alignSelf: 'stretch' },
  loading: { height: SETTER_CIRCLE + 40, alignItems: 'center', justifyContent: 'center' },
});
