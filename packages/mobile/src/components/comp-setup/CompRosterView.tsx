import { memo, useCallback, useMemo, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { CompEntrantStatus, CompSetupEntrant } from '@boardsesh/graphql/operations/comps';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { EmptyState } from '../EmptyState';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { StatusPill, type StatusPillTone } from '../StatusPill';
import { Text } from '../Text';
import { ART_SLOTS } from '../art-slot';
import { useCompRowMenu, type CompRowMenuItem } from './CompRowMenu';

export type RosterAction = 'checkIn' | 'noShow' | 'registered' | 'up' | 'down' | 'edit' | 'remove';

export type RosterPermissions = {
  /** Hosts and judges, until the category finishes. */
  canCheckIn: boolean;
  /** Hosts: names, consent and running order, until the category finishes. */
  canEdit: boolean;
  /** Hosts, before the category starts. */
  canRemove: boolean;
};

export type CompRosterViewProps = {
  entrants: readonly CompSetupEntrant[];
  divisionNames: ReadonlyMap<string, string>;
  permissions: RosterPermissions;
  onAction: (entrant: CompSetupEntrant, action: RosterAction) => void;
  header: ReactElement;
};

type RosterItem = { entrant: CompSetupEntrant; isFirst: boolean; isLast: boolean; position: GroupedCellPosition };

const keyExtractor = (item: RosterItem) => item.entrant.uuid;

const STATUS_TONES: Record<CompEntrantStatus, StatusPillTone | null> = {
  registered: null,
  checked_in: 'positive',
  no_show: 'warning',
  withdrawn: 'neutral',
};

/** Climbers in running order, the order they climb each rung. */
export function sortByRunningOrder(entrants: readonly CompSetupEntrant[]): CompSetupEntrant[] {
  return [...entrants].sort((left, right) => left.runningOrder - right.runningOrder);
}

/**
 * A category's roster in running order. Each row's ⋯ holds check in, no-show
 * and, for hosts, the order, the edit and remove. Virtualised: a roster can
 * reach a hundred climbers.
 */
export function CompRosterView({ entrants, divisionNames, permissions, onAction, header }: CompRosterViewProps) {
  const { t } = useTranslation('comps');
  const bottomChrome = useBottomChromeMetrics();
  const items = useMemo(() => {
    const sorted = sortByRunningOrder(entrants);
    return sorted.map((entrant, index) => ({
      entrant,
      isFirst: index === 0,
      isLast: index === sorted.length - 1,
      position: groupedCellPosition(index, sorted.length),
    }));
  }, [entrants]);
  const contentStyle = useMemo(
    () => ({ paddingTop: spacing[4], paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }),
    [bottomChrome.scrollBottomPadding],
  );
  const renderItem = useCallback(
    ({ item }: { item: RosterItem }) => (
      <InsetGroupedCell position={item.position} separatorInset="compact">
        <RosterRow
          entrant={item.entrant}
          divisionName={divisionNames.get(item.entrant.divisionUuid) ?? ''}
          isFirst={item.isFirst}
          isLast={item.isLast}
          permissions={permissions}
          onAction={onAction}
        />
      </InsetGroupedCell>
    ),
    [divisionNames, permissions, onAction],
  );
  const empty = useMemo(
    () => (
      <View style={styles.gutter}>
        <EmptyState size="section" icon="people" title={t('roster.emptyTitle')} body={t('roster.emptyBody')} />
      </View>
    ),
    [t],
  );
  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={contentStyle}
      testID="comp-roster-list"
    />
  );
}

const RosterRow = memo(function RosterRow({
  entrant,
  divisionName,
  isFirst,
  isLast,
  permissions,
  onAction,
}: {
  entrant: CompSetupEntrant;
  divisionName: string;
  isFirst: boolean;
  isLast: boolean;
  permissions: RosterPermissions;
  onAction: (entrant: CompSetupEntrant, action: RosterAction) => void;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const art = useMemo(
    () => (
      <View style={[styles.order, { backgroundColor: systemColors.tertiaryFill }]}>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {String(entrant.runningOrder)}
        </Text>
      </View>
    ),
    [entrant.runningOrder, systemColors.tertiaryFill, systemColors.secondaryLabel],
  );
  const tone = STATUS_TONES[entrant.status];
  const status = useMemo(
    () => (tone ? <StatusPill label={t(`entrantStatus.${entrant.status}`)} tone={tone} /> : undefined),
    [tone, entrant.status, t],
  );
  const subtitle = [divisionName, entrant.nameConsent ? t('roster.nameShown') : t('roster.nameHidden')]
    .filter(Boolean)
    .join(' · ');

  const items = useMemo<CompRowMenuItem<RosterAction>[]>(() => {
    const menu: CompRowMenuItem<RosterAction>[] = [];
    const withdrawn = entrant.status === 'withdrawn';
    if (permissions.canCheckIn && !withdrawn) {
      if (entrant.status !== 'checked_in') {
        menu.push({ key: 'checkIn', label: t('roster.checkIn') });
      }
      if (entrant.status !== 'no_show') {
        menu.push({ key: 'noShow', label: t('roster.noShow') });
      }
      if (entrant.status !== 'registered') {
        menu.push({ key: 'registered', label: t('roster.backToRegistered') });
      }
    }
    if (permissions.canEdit) {
      if (!isFirst) {
        menu.push({ key: 'up', label: t('menu.moveUp'), dividerBefore: menu.length > 0 });
      }
      if (!isLast) {
        menu.push({ key: 'down', label: t('menu.moveDown'), dividerBefore: menu.length > 0 && isFirst });
      }
      menu.push({ key: 'edit', label: t('roster.edit'), dividerBefore: menu.length > 0 });
    }
    if (permissions.canRemove) {
      menu.push({ key: 'remove', label: t('roster.remove'), destructive: true, dividerBefore: true });
    }
    return menu;
  }, [entrant.status, permissions, isFirst, isLast, t]);
  const select = useCallback((action: RosterAction) => onAction(entrant, action), [onAction, entrant]);
  const menu = useCompRowMenu(items, select, t('roster.actions', { name: entrant.screenName }));

  return (
    <ArtRow
      art={art}
      artSize="compact"
      title={entrant.screenName}
      titleVariant="body"
      subtitle={subtitle}
      status={status}
      accessory={menu.accessory}
      accessibilityLabel={t('roster.rowLabel', {
        order: entrant.runningOrder,
        name: entrant.screenName,
        details: subtitle,
      })}
      accessibilityActions={menu.accessibilityActions}
      onAccessibilityAction={menu.onAccessibilityAction}
      testID={`comp-roster-entrant-${entrant.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: spacing[4] },
  order: {
    width: ART_SLOTS.compact.width,
    height: ART_SLOTS.compact.width,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
