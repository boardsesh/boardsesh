import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import type { CompLeadUp } from '../../../lib/comps/comp-lead-up';
import type { GymNotice } from '../../../lib/gym-notices/gym-notice-requests';
import { spacing } from '../../../theme/tokens';
import { GymNoticeCard } from '../../gym-notice/GymNoticeCard';
import { GymPicksShelf } from '../../gym-picks/GymPicksShelf';
import { SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP, ShelfHeader } from '../../ShelfHeader';
import { TextAction } from '../../TextAction';
import type { ClimbedToday } from './climbed-here-today';
import { ClimbedHereToday } from './ClimbedHereToday';
import { HomeGymComp } from './HomeGymComp';
import { HomeGymPick } from './HomeGymPick';

export type HomeGymSectionViewProps = {
  gymName: string;
  /** Null, or empty, for every part that has nothing to say. */
  notice: GymNotice | null;
  picks: readonly GymPickRow[];
  today: ClimbedToday | null;
  comp: CompLeadUp | null;
  onOpenGym: () => void;
  onOpenToday: () => void;
  onOpenPick: (pick: GymPickRow, position: number) => void;
  onOpenComp: () => void;
  onReportNotice: (notice: GymNotice) => void;
  onRemoveNotice: (notice: GymNotice) => void;
};

const Part = ({ children }: { children: ReactNode }) => <View style={styles.part}>{children}</View>;

/** "At {gym}" drawn, for Home and for stories. Nothing at all when no part has anything. */
export const HomeGymSectionView = memo(function HomeGymSectionView({
  gymName,
  notice,
  picks,
  today,
  comp,
  onOpenGym,
  onOpenToday,
  onOpenPick,
  onOpenComp,
  onReportNotice,
  onRemoveNotice,
}: HomeGymSectionViewProps) {
  const { t } = useTranslation('feed');
  const { t: boards } = useTranslation('boards');
  const hasPicks = picks.length > 0;
  if (!notice && !hasPicks && !today && !comp) {
    return null;
  }
  const title = t('mobile.home.sections.gym.title', { gym: gymName });
  const picksTitle = t('mobile.home.sections.gym.picks');
  const seeGym = boards('mobile.gyms.seeGym');
  // With nothing above the picks, their shelf has the section's header: two titles would sit on each other.
  // One pick is a card and no shelf, so it never leads.
  const isShelf = picks.length > 1;
  const picksLead = isShelf && !notice;
  return (
    <View testID="home-section-gym">
      {picksLead ? null : (
        <View style={styles.header}>
          <ShelfHeader
            title={title}
            action={{ label: seeGym, onPress: onOpenGym, accessibilityLabel: `${seeGym}, ${gymName}` }}
          />
        </View>
      )}
      {notice ? (
        <Part>
          <GymNoticeCard notice={notice} onReport={onReportNotice} onRemove={onRemoveNotice} />
        </Part>
      ) : null}
      {hasPicks && !isShelf ? (
        <Part>
          <HomeGymPick pick={picks[0]} onOpen={onOpenPick} />
        </Part>
      ) : null}
      {isShelf ? (
        <GymPicksShelf
          picks={picks}
          size="large"
          title={picksLead ? title : picksTitle}
          caption={picksLead ? picksTitle : undefined}
          headerAction={
            picksLead ? (
              <TextAction
                label={seeGym}
                onPress={onOpenGym}
                accessibilityLabel={`${seeGym}, ${gymName}`}
                chevron
                reach="up"
              />
            ) : undefined
          }
          onOpenPick={onOpenPick}
          testID="home-gym-picks"
        />
      ) : null}
      {today ? (
        <Part>
          <ClimbedHereToday today={today} onOpen={onOpenToday} />
        </Part>
      ) : null}
      {comp ? (
        <Part>
          <HomeGymComp comp={comp} onOpen={onOpenComp} />
        </Part>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  header: { paddingBottom: SHELF_HEADER_CONTENT_GAP },
  part: { paddingHorizontal: spacing[4], paddingBottom: SHELF_SECTION_GAP },
});
