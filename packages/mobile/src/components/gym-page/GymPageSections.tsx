// The gym page's blocks, one per list cell. Each reads its own theme and copy,
// so the screen's `renderItem` depends on the data and one actions object only.

import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { CardActionRow } from '../CardActionRow';
import { Card } from '../Card';
import { EmptyState } from '../EmptyState';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { SHELF_SECTION_GAP, ShelfHeader, ShelfSection, SHELF_HEADER_CONTENT_GAP } from '../ShelfHeader';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import {
  gymWebsiteLabel,
  type GymClaimCard,
  type GymInfoRow,
  type GymStaffTool,
  type GymStartRow,
} from './gym-page-view-model';
import { GymLinkRow } from './GymStaffSections';

// The top block and the link-row groups have their own files; re-exported so
// the page's imports stay put.
export { GymPageTopBlock } from './GymPageTopBlock';
export { GymStaffToolsSection, GymStartHereSection } from './GymStaffSections';

/** Everything a block can do, handed to every block as one stable object. */
export type GymPageActions = {
  onOpenAddress: () => void;
  onClaim: () => void;
  onSignIn: () => void;
  onStartRow: (row: GymStartRow) => void;
  onStaffTool: (tool: GymStaffTool) => void;
  onInfoRow: (row: GymInfoRow) => void;
  onSetUpBoard: () => void;
  onRetryBoards: () => void;
  onReport: () => void;
};

// --- boards ---

/** The Boards shelf's header, with the count once the list is in. */
export const GymBoardsHeader = memo(function GymBoardsHeader({ count }: { count: number | null }) {
  const { t } = useTranslation('boards');
  return (
    <View style={styles.boardsHeader}>
      <ShelfHeader
        title={t('mobile.gymPage.boardsTitle')}
        caption={count !== null && count > 0 ? t('mobile.gyms.boardCount', { count }) : undefined}
        testID="gym-page-boards-header"
      />
    </View>
  );
});

export const GymBoardsLoading = memo(function GymBoardsLoading() {
  return (
    <View style={styles.boardsState}>
      <ActivityIndicator />
    </View>
  );
});

export const GymBoardsError = memo(function GymBoardsError({ actions }: { actions: GymPageActions }) {
  const { t } = useTranslation('boards');
  return (
    <View style={styles.sectionEnd}>
      <EmptyState
        size="quiet"
        title={t('mobile.gymPage.boardsError')}
        actions={<TextAction label={t('mobile.gymPage.boardsRetry')} onPress={actions.onRetryBoards} />}
      />
    </View>
  );
});

export const GymBoardsEmpty = memo(function GymBoardsEmpty({ actions }: { actions: GymPageActions }) {
  const { t } = useTranslation('boards');
  return (
    <View style={styles.boardsState}>
      <EmptyState
        size="section"
        icon="boards"
        title={t('mobile.gymPage.emptyBoardsTitle')}
        body={t('mobile.gymPage.emptyBoardsBody')}
        actions={<Button title={t('mobile.gymPage.emptyBoardsAction')} onPress={actions.onSetUpBoard} />}
        testID="gym-page-boards-empty"
      />
    </View>
  );
});

// --- info ---

const InfoRow = memo(function InfoRow({
  label,
  value,
  detail,
  external,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  detail?: string;
  external?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const { systemColors } = useTheme();
  const body = (
    <>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="footnote" tone="secondary">
          {label}
        </Text>
        <Text variant="body" color={onPress ? systemColors.accent : systemColors.label} selectable={!onPress}>
          {value}
        </Text>
        {detail ? (
          <Text variant="footnote" tone="secondary">
            {detail}
          </Text>
        ) : null}
      </View>
      {external ? <Icon name="open.external" size={15} color={systemColors.tertiaryLabel} /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View style={insetGroupedRowStyles.row} accessible testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      rippleColor={systemColors.label as string}
      accessibilityRole="link"
      style={insetGroupedRowStyles.row}
      testID={testID}
    >
      {body}
    </PressableSurface>
  );
});

/** Hours, website, phone and email: only the ones the gym has set. */
export const GymInfoSection = memo(function GymInfoSection({
  gym,
  rows,
  actions,
}: {
  gym: Pick<Gym, 'hours' | 'hoursUpdatedAt' | 'website' | 'contactPhone' | 'contactEmail'>;
  rows: readonly GymInfoRow[];
  actions: GymPageActions;
}) {
  const { t } = useTranslation('boards');
  const openWebsite = useCallback(() => actions.onInfoRow('website'), [actions]);
  const callPhone = useCallback(() => actions.onInfoRow('phone'), [actions]);
  const sendEmail = useCallback(() => actions.onInfoRow('email'), [actions]);
  const hoursUpdated = formatRelativeTime(gym.hoursUpdatedAt);
  return (
    <ShelfSection title={t('mobile.gymPage.infoTitle')} testID="gym-page-info">
      <View style={styles.gutter}>
        <InsetGroupedList separatorInset="gutter">
          {rows.map((row) => {
            switch (row) {
              case 'hours':
                return (
                  <InfoRow
                    key={row}
                    label={t('mobile.gymPage.hours')}
                    value={gym.hours?.trim() ?? ''}
                    detail={hoursUpdated ? t('mobile.gymPage.hoursUpdated', { when: hoursUpdated }) : undefined}
                    testID="gym-page-info-hours"
                  />
                );
              case 'website':
                return (
                  <InfoRow
                    key={row}
                    label={t('mobile.gymPage.website')}
                    value={gymWebsiteLabel(gym.website ?? '')}
                    external
                    onPress={openWebsite}
                    testID="gym-page-info-website"
                  />
                );
              case 'phone':
                return (
                  <InfoRow
                    key={row}
                    label={t('mobile.gymPage.phone')}
                    value={gym.contactPhone?.trim() ?? ''}
                    onPress={callPhone}
                    testID="gym-page-info-phone"
                  />
                );
              case 'email':
                return (
                  <InfoRow
                    key={row}
                    label={t('mobile.gymPage.email')}
                    value={gym.contactEmail?.trim() ?? ''}
                    onPress={sendEmail}
                    testID="gym-page-info-email"
                  />
                );
            }
          })}
        </InsetGroupedList>
      </View>
    </ShelfSection>
  );
});

// --- claim and report ---

/** "Run this gym?" for anyone who can claim it; the pending note once they have. */
export const GymClaimCardBlock = memo(function GymClaimCardBlock({
  card,
  gymName,
  actions,
}: {
  card: Exclude<GymClaimCard, 'hidden'>;
  gymName: string;
  actions: GymPageActions;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const resolveGymClaimCardBlock = () => {
    if (card === 'denied' || card === 'deniedClosed') {
      return (
        <View style={styles.claim} testID="gym-page-claim-denied">
          <View style={styles.pending}>
            <Icon name="info" size={20} color={systemColors.secondaryLabel} />
            <Text variant="subheadline" tone="secondary" style={styles.pendingText}>
              {/* One card for a denial, an expiry and a revert. Without Try again
                    (the gym can't be claimed now), the copy doesn't offer it either. */}
              {card === 'denied'
                ? t('mobile.gymPage.claimDenied', {
                    gym: gymName,
                  })
                : t('mobile.gymPage.claimDeniedClosed', {
                    gym: gymName,
                  })}
            </Text>
          </View>
          {card === 'denied' ? (
            <CardActionRow
              primary={{ title: t('mobile.gymPage.claimRetry'), variant: 'tonal', onPress: actions.onClaim }}
              style={styles.claimActions}
            />
          ) : null}
        </View>
      );
    }
    if (card === 'pending') {
      return (
        <View style={styles.pending}>
          <Icon name="clock" size={20} color={systemColors.secondaryLabel} />
          <Text variant="subheadline" tone="secondary" style={styles.pendingText}>
            {t('mobile.gymPage.claimPending')}
          </Text>
        </View>
      );
    }
    return (
      <View style={styles.claim}>
        <Text variant="headline" accessibilityRole="header">
          {t('mobile.gymPage.claimTitle')}
        </Text>
        <Text variant="subheadline" tone="secondary">
          {t('mobile.gymPage.claimBody')}
        </Text>
        <CardActionRow
          primary={{
            title: card === 'signIn' ? t('mobile.gymPage.claimCtaSignedOut') : t('mobile.gymPage.claimCta'),
            variant: 'tonal',
            onPress: card === 'signIn' ? actions.onSignIn : actions.onClaim,
          }}
          style={styles.claimActions}
        />
      </View>
    );
  };
  return (
    <View style={[styles.gutter, styles.sectionEnd]} testID="gym-page-claim-card">
      <Card>{resolveGymClaimCardBlock()}</Card>
    </View>
  );
});

/** Report a problem: the last row of the page, in its own group. */
export const GymReportSection = memo(function GymReportSection({ actions }: { actions: GymPageActions }) {
  const { t } = useTranslation('boards');
  return (
    <View style={[styles.gutter, styles.sectionEnd]}>
      <InsetGroupedList>
        <GymLinkRow
          icon="flag"
          label={t('mobile.gymPage.report')}
          onPress={actions.onReport}
          testID="gym-page-report"
        />
      </InsetGroupedList>
    </View>
  );
});

const styles = StyleSheet.create({
  gutter: {
    paddingHorizontal: spacing[4],
  },
  boardsHeader: {
    paddingBottom: SHELF_HEADER_CONTENT_GAP,
  },
  boardsState: {
    paddingBottom: SHELF_SECTION_GAP,
    paddingHorizontal: spacing[4],
  },
  sectionEnd: {
    paddingBottom: SHELF_SECTION_GAP,
  },
  claim: {
    gap: spacing[2],
  },
  claimActions: {
    marginTop: spacing[2],
  },
  pending: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  pendingText: {
    flex: 1,
  },
});
