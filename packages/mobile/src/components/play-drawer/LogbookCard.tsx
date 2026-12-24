import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { spacing } from '../../theme/tokens';
import { CollapsibleSection } from '../CollapsibleSection';
import { CompareOffer } from '../video-compare/CompareOffer';
import { DeferredLogbookBody } from './logbook/DeferredLogbookBody';
import { LogbookSection } from './LogbookSection';

type LogbookCardProps = Pick<ComponentProps<typeof CollapsibleSection>, 'summary' | 'onHeaderLayout' | 'onToggle'> &
  Pick<ComponentProps<typeof LogbookSection>, 'layoutId' | 'isMirrored' | 'onOpenFullLogbook' | 'cardActions'> &
  Pick<ComponentProps<typeof DeferredLogbookBody>, 'sectionsReady'> & {
    climb: Climb;
    boardName: BoardName;
    angle: number;
    /** The player is open. Until then the card is only its header. */
    enabled: boolean;
    /** The first section below the board, so its top shows on the first screen. */
    isFirst: boolean;
  };

/** The Logbook under the player. The offer to compare videos stays in view while the card is folded. */
export function LogbookCard({
  climb,
  boardName,
  angle,
  summary,
  onHeaderLayout,
  onToggle,
  enabled,
  sectionsReady,
  isFirst,
  ...section
}: LogbookCardProps) {
  const { t } = useTranslation('session');
  return (
    <CollapsibleSection
      title={t('mobile.logbook.title')}
      summary={summary}
      keepSummaryWhenExpanded
      defaultExpanded
      persistKey="logbook"
      onHeaderLayout={onHeaderLayout}
      onToggle={onToggle}
      footer={
        enabled ? <CompareOffer climb={climb} boardName={boardName} angle={angle} style={styles.offer} /> : undefined
      }
    >
      <DeferredLogbookBody
        climbUuid={climb.uuid}
        sectionsReady={sectionsReady}
        peeksOntoFirstScreen={enabled && isFirst}
      >
        <LogbookSection
          climbUuid={climb.uuid}
          boardName={boardName}
          angle={angle}
          userAscents={climb.userAscents}
          userAttempts={climb.userAttempts}
          {...section}
        />
      </DeferredLogbookBody>
    </CollapsibleSection>
  );
}

// The card's own insets, as its header and body have.
const styles = StyleSheet.create({
  offer: { paddingHorizontal: spacing[4], paddingBottom: spacing[3] },
});
