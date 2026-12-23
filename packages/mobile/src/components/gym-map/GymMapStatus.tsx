import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { GYM_FINDER_COPY, copy as copyRef, type FinderAction, type FinderState } from '@boardsesh/gym-finder';
import { Text } from '../Text';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';

export type GymMapActions = Readonly<Record<FinderAction, (() => void) | undefined>>;

const ACTION_COPY = {
  retry: GYM_FINDER_COPY.action.retry,
  allowLocation: GYM_FINDER_COPY.action.allow,
  openSettings: GYM_FINDER_COPY.action.openSettings,
  goToNearest: GYM_FINDER_COPY.action.goThere,
  addGym: GYM_FINDER_COPY.action.addGym,
  clearFilters: GYM_FINDER_COPY.action.clearFilters,
  searchAllListings: GYM_FINDER_COPY.action.searchAllListings,
  retrySearch: GYM_FINDER_COPY.action.retry,
} as const;

function ActionButtons({
  actions,
  handlers,
  copy,
}: {
  actions: readonly FinderAction[];
  handlers: GymMapActions;
  copy: GymFinderCopy;
}) {
  const shown = actions.filter((action): action is keyof typeof ACTION_COPY => action in ACTION_COPY);
  if (shown.length === 0) {
    return null;
  }
  return (
    <View style={styles.actions}>
      {shown.map((action, index) => {
        const onPress = handlers[action];
        return onPress ? (
          <Button
            key={action}
            title={copy.render(copyRef(ACTION_COPY[action]))}
            onPress={onPress}
            size="small"
            // Primary last: the first of two is the quieter one.
            variant={index === shown.length - 1 ? 'filled' : 'tonal'}
          />
        ) : null;
      })}
    </View>
  );
}

/**
 * What the list says above its rows (verdict §4.2): the offline or refresh
 * notice, the location row, and why there are rows or none. Error and offline
 * never read as "No gyms".
 */
export const GymMapStatus = memo(function GymMapStatus({
  state,
  handlers,
  copy,
}: {
  state: FinderState;
  handlers: GymMapActions;
  copy: GymFinderCopy;
}) {
  const { systemColors } = useTheme();
  const { notice, prompt } = state;
  const loading = state.key === 'loading';
  return (
    <View style={styles.status} testID={`gym-map-state-${state.key}`}>
      {notice ? (
        <PressableSurface
          onPress={handlers.retry}
          disabled={!notice.actions.includes('retry')}
          accessibilityRole={notice.actions.includes('retry') ? 'button' : 'text'}
          style={[styles.pill, { backgroundColor: systemColors.tertiaryFill }]}
        >
          <Text variant="footnote">{notice.title ? copy.render(notice.title) : ''}</Text>
        </PressableSurface>
      ) : null}
      {prompt ? (
        <View
          style={[styles.prompt, { backgroundColor: systemColors.tertiaryFill }]}
          testID={`gym-map-prompt-${prompt.key}`}
        >
          <View style={styles.flex}>
            {prompt.title ? <Text variant="headline">{copy.render(prompt.title)}</Text> : null}
            {prompt.body ? (
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {copy.render(prompt.body)}
              </Text>
            ) : null}
          </View>
          <ActionButtons actions={prompt.actions} handlers={handlers} copy={copy} />
        </View>
      ) : null}
      {loading ? (
        <ActivityIndicator
          accessibilityLabel={state.title ? copy.render(state.title) : undefined}
          style={styles.loading}
        />
      ) : (
        <View style={styles.body}>
          {state.title ? (
            <Text
              variant={state.key === 'area' || state.key === 'truncated' ? 'footnote' : 'headline'}
              color={state.key === 'area' || state.key === 'truncated' ? systemColors.secondaryLabel : undefined}
            >
              {copy.render(state.title)}
            </Text>
          ) : null}
          {state.body ? (
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {copy.render(state.body)}
            </Text>
          ) : null}
          <ActionButtons actions={state.actions} handlers={handlers} copy={copy} />
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  status: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
    gap: spacing[3],
  },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    borderRadius: borderRadius.full,
  },
  prompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
    borderRadius: borderRadius.lg,
  },
  flex: {
    flex: 1,
  },
  body: {
    gap: spacing[1],
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing[2],
    marginTop: spacing[1],
  },
  loading: {
    paddingVertical: spacing[6],
  },
});
