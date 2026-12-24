import { memo, useCallback } from 'react';
import { View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';
import type { BlockedUser } from '../../lib/user-blocks/user-block-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { ListRow } from '../ListRow';
import { PeopleCardEdge, PeopleCardRow, PeopleCardSeparator, peoplePage } from '../privacy/PeopleCard';
import { Text } from '../Text';
import { useBlockWords } from './use-block-words';

const AVATAR_SIZE = 36;
const keyOf = ({ id }: BlockedUser) => id;

type RowProps = {
  climber: BlockedUser;
  disabled: boolean;
  isBusy: boolean;
  onUnblock: (climber: BlockedUser) => void;
};

const BlockedClimberRow = memo(function BlockedClimberRow({ climber, disabled, isBusy, onUnblock }: RowProps) {
  const { t } = useTranslation('settings');
  const { displayName, avatarUrl } = climber;
  const words = useBlockWords(displayName);
  return (
    <PeopleCardRow>
      <ListRow
        title={displayName?.trim() || t('privacy.climber')}
        showSeparator={false}
        leading={<Avatar uri={avatarUrl} name={displayName} size={AVATAR_SIZE} />}
        trailing={
          <Button
            title={t('block.unblock')}
            accessibilityLabel={words.unblock}
            variant="text"
            size="small"
            disabled={disabled}
            loading={isBusy}
            onPress={() => onUnblock(climber)}
          />
        }
      />
    </PeopleCardRow>
  );
});

export type BlockedClimbersViewProps = {
  climbers: readonly BlockedUser[];
  isOffline: boolean;
  /** The one that is being unblocked. */
  busyId: string | null;
  trouble: BlockTrouble | null;
  onUnblock: (climber: BlockedUser) => void;
};

/** Everyone this climber blocks, with Unblock on each row. One tap, as it takes nothing away. */
export function BlockedClimbersView({ climbers, isOffline, busyId, trouble, onUnblock }: BlockedClimbersViewProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const words = useBlockWords(null);
  const isLocked = isOffline || busyId !== null;
  const renderClimber = useCallback(
    ({ item }: { item: BlockedUser }) => (
      <BlockedClimberRow climber={item} disabled={isLocked} isBusy={item.id === busyId} onUnblock={onUnblock} />
    ),
    [isLocked, busyId, onUnblock],
  );
  const page = [peoplePage.page, { backgroundColor: systemColors.groupedBackground }];
  if (climbers.length === 0) {
    return (
      <View style={page}>
        <EmptyState size="screen" icon="blocked" title={t('block.nobody')} body={t('block.nobodyBody')} />
      </View>
    );
  }
  const notice = trouble ? words.trouble(trouble) : isOffline && t('block.offline');
  return (
    <View style={page}>
      <FlashList
        data={climbers}
        renderItem={renderClimber}
        keyExtractor={keyOf}
        ItemSeparatorComponent={PeopleCardSeparator}
        ListHeaderComponent={
          <>
            {notice ? (
              <Text
                variant="footnote"
                color={trouble ? systemColors.error : systemColors.secondaryLabel}
                accessibilityRole={trouble ? 'alert' : undefined}
                style={peoplePage.notice}
              >
                {notice}
              </Text>
            ) : null}
            <PeopleCardEdge edge="top" />
          </>
        }
        ListFooterComponent={
          <>
            <PeopleCardEdge edge="bottom" />
            <Text variant="footnote" color={systemColors.secondaryLabel} style={peoplePage.footer}>
              {t('block.listFooter')}
            </Text>
          </>
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingTop: spacing[4], paddingBottom: scrollBottomPadding + spacing[4] }}
      />
    </View>
  );
}
