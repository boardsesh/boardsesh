import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { EmptyState } from '../EmptyState';
import { Icon } from '../Icon';
import { InsetGroupedList } from '../InsetGroupedList';
import { SHELF_SECTION_GAP, ShelfSection } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { CompStatusPill } from '../comp-setup/CompStatusPill';
import { formatCompStart } from '../comp-setup/comp-setup-format';
import { GymCompLeadUpCard } from '../comp-climber/GymCompLeadUpCard';
import type { CompLeadUp } from '../../lib/comps/comp-lead-up';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';

export type GymCompsSectionState = 'loading' | 'ready' | 'error';

export type GymCompsSectionViewProps = {
  comps: readonly CompSummary[];
  state: GymCompsSectionState;
  /** Gym staff: drafts are in `comps`, and New comp shows. */
  canCreate: boolean;
  onOpenComp: (comp: CompSummary) => void;
  onNewComp: () => void;
  onRetry: () => void;
  /** A climber's next comp within 7 days, drawn as a card with "I'm in" above the list. */
  leadUp?: { comp: CompSummary; leadUp: CompLeadUp; onJoin: (comp: CompSummary) => void } | null;
};

/**
 * The gym page's Comps shelf: live first, then upcoming, drafts for staff, then
 * the last few finished (`orderGymComps`). Draws nothing for a climber while it
 * loads, when it fails, or when the gym has no comp, so the page doesn't grow a
 * shelf that says nothing. Staff always see it, with New comp in the header.
 * Every row opens: staff get the setup, climbers the Comp screen.
 */
export const GymCompsSectionView = memo(function GymCompsSectionView({
  comps,
  state,
  canCreate,
  onOpenComp,
  onNewComp,
  onRetry,
  leadUp,
}: GymCompsSectionViewProps) {
  const { t } = useTranslation('comps');
  if (!canCreate && (state !== 'ready' || comps.length === 0)) {
    return null;
  }
  if (canCreate && state === 'loading') {
    return null;
  }
  const action = canCreate ? { label: t('section.newComp'), onPress: onNewComp } : undefined;
  const listed = leadUp ? comps.filter((comp) => comp.uuid !== leadUp.comp.uuid) : comps;
  return (
    <ShelfSection title={t('section.title')} action={action} testID="gym-page-comps">
      <View style={styles.gutter}>
        {state === 'error' ? (
          <EmptyState
            size="quiet"
            title={t('section.loadError')}
            actions={<TextAction label={t('section.reload')} onPress={onRetry} />}
          />
        ) : null}
        {state === 'ready' && comps.length === 0 ? <EmptyState size="quiet" title={t('section.staffEmpty')} /> : null}
        {leadUp ? (
          <GymCompLeadUpCard comp={leadUp.comp} leadUp={leadUp.leadUp} onOpen={onOpenComp} onJoin={leadUp.onJoin} />
        ) : null}
        {listed.length > 0 ? (
          <InsetGroupedList separatorInset="regular">
            {listed.map((comp) => (
              <GymCompRow key={comp.uuid} comp={comp} onOpen={onOpenComp} />
            ))}
          </InsetGroupedList>
        ) : null}
      </View>
    </ShelfSection>
  );
});

const GymCompRow = memo(function GymCompRow({
  comp,
  onOpen,
}: {
  comp: CompSummary;
  /** Staff open the setup; everyone else the Comp screen. */
  onOpen: (comp: CompSummary) => void;
}) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onOpen(comp), [onOpen, comp]);
  const art = useMemo(() => <Icon name="flag" size={22} color={systemColors.secondaryLabel} />, [systemColors]);
  const timeZone = useCompTimeZone();
  const when = formatCompStart(comp.startsAt, i18n.language, timeZone) ?? t('summary.noDate');
  const status = useMemo(() => <CompStatusPill status={comp.status} />, [comp.status]);
  return (
    <ArtRow
      art={art}
      artSize="regular"
      title={comp.name}
      titleVariant="body"
      subtitle={t('summary.line', { board: comp.boardName, when })}
      status={status}
      accessory="chevron"
      onPress={handlePress}
      testID={`gym-page-comp-${comp.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  // The lead-up card and the list are two cards: the gym page's gap between cards.
  gutter: { paddingHorizontal: spacing[4], gap: SHELF_SECTION_GAP },
});
