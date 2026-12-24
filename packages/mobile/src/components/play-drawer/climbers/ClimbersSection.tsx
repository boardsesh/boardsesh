import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { CollapsibleSection } from '../../CollapsibleSection';
import { ClimbersCard } from './ClimbersCard';
import { useClimberCount } from './use-climber-count';
import type { ClimbersCardActions } from './use-climbers-sheets';
import { getCachedNumberFormat } from '../../../lib/intl-formatter-cache';

type ClimbersSectionProps = {
  climb: Climb;
  boardName: string;
  /** The angle the board is set to. */
  angle: number;
  climbGradeId: number | null;
  isAuthenticated: boolean;
  viewerHasLogged: boolean;
  /** The body may mount: the climber has scrolled to the sections. */
  bodyReady: boolean;
  settled: boolean;
  actions?: ClimbersCardActions;
  onHeaderLayout?: (height: number) => void;
  onToggle?: (expanded: boolean) => void;
};

/**
 * The Climbers section: its header with the count, and the card. A component of
 * its own so a like or a new page of logs re-renders this and not every section
 * of the drawer.
 */
export const ClimbersSection = memo(function ClimbersSection({
  climb,
  boardName,
  angle,
  climbGradeId,
  isAuthenticated,
  viewerHasLogged,
  bodyReady,
  settled,
  actions,
  onHeaderLayout,
  onToggle,
}: ClimbersSectionProps) {
  const { t, i18n } = useTranslation('session');
  const count = useClimberCount(boardName, climb.uuid, isAuthenticated);
  return (
    <CollapsibleSection
      title={t('mobile.climberLogs.title')}
      titleDetail={count === null || count === 0 ? undefined : getCachedNumberFormat(i18n.language).format(count)}
      defaultExpanded
      persistKey="climberLogs"
      onHeaderLayout={onHeaderLayout}
      onToggle={onToggle}
    >
      {bodyReady ? (
        <ClimbersCard
          climbUuid={climb.uuid}
          boardName={boardName}
          angle={angle}
          climbGradeId={climbGradeId}
          isAuthenticated={isAuthenticated}
          viewerHasLogged={viewerHasLogged}
          settled={settled}
          actions={actions}
        />
      ) : null}
    </CollapsibleSection>
  );
});
