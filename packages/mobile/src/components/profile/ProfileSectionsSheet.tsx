import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { hapticSelection } from '../../lib/haptics';
import type { BenchmarkTerm } from '../../lib/profile-benchmarks/benchmark-model';
import {
  describeProfileSectionsEdit,
  isDefaultProfileLayout,
  profileSectionsStore,
  useProfileSectionLayout,
  withProfileSectionMoved,
  type ProfileSectionId,
} from '../../lib/profile-sections';
import { trackProfileSectionsEdited } from '../../lib/profile-summary/profile-summary-analytics';
import { isSameSectionLayout, type SectionLayout, type SectionMoveDirection } from '../../lib/section-layout';
import type { SectionLayoutRowModel } from '../section-layout/SectionLayoutList';
import {
  SectionLayoutSheetFooter,
  SectionLayoutSheetFrame,
  SectionLayoutSheetIntro,
  SectionLayoutSheetList,
  sectionLayoutSheetStyles,
  type SectionLayoutSheetAction,
} from '../section-layout/SectionLayoutSheet';

/** Each section's switch label: the card's own title, so the sheet and the page agree. */
function useSectionLabels(benchmarkTerm: BenchmarkTerm): Record<ProfileSectionId, string> {
  const { t } = useTranslation('you');
  const { t: tPlaylists } = useTranslation('playlists');
  const { t: tContributions } = useTranslation('contributions');
  return useMemo(
    () => ({
      topSends: t('mobile.profileSummary.topSends.title'),
      grades: t('mobile.profileSummary.grades.title'),
      // The card's own title: "Verified" when the scope is Kilter alone, as the card then reads.
      benchmarks:
        benchmarkTerm === 'verified'
          ? t('mobile.profileSummary.benchmarks.titleVerified')
          : t('mobile.profileSummary.benchmarks.titleBenchmark'),
      climbingDays: t('mobile.profileSummary.days.title'),
      months: t('mobile.profileSummary.months.title'),
      sessions: t('mobile.profileSummary.sessions.title'),
      logbook: t('mobile.profileSummary.logbook.title'),
      points: tContributions('shelf.title'),
      playlists: tPlaylists('save.profile.title'),
      betaVideos: t('mobile.profile.betaShelf.title'),
    }),
    [t, tPlaylists, tContributions, benchmarkTerm],
  );
}

/**
 * Edit sections: a switch and ↑/↓ arrows per Profile section, Show all and
 * Hide all above, Restore defaults under. Choices apply at once and the page
 * redraws behind the sheet; one `Profile Sections Edited` goes out on close.
 */
export const ProfileSectionsSheet = memo(function ProfileSectionsSheet({
  visible,
  onClose,
  benchmarkTerm = 'benchmark',
  pointsAvailable = false,
  onPresented,
}: {
  visible: boolean;
  onClose: () => void;
  /** The word the Benchmarks card is titled with on this Profile's scope. */
  benchmarkTerm?: BenchmarkTerm;
  /** The server shows this climber points. Without it the Points row is left out: it would draw nothing. */
  pointsAvailable?: boolean;
  /** Once the sheet has presented, for a story capture. */
  onPresented?: () => void;
}) {
  const { t } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const layout = useProfileSectionLayout();
  const labels = useSectionLabels(benchmarkTerm);

  // A row left out stays as it is through every edit here, switch and slot.
  const isListed = useCallback(
    (sectionId: ProfileSectionId) => sectionId !== 'points' || pointsAvailable,
    [pointsAvailable],
  );
  // Read on close, so the report counts the rows the sheet listed then.
  const isListedOnClose = useRef(isListed);
  isListedOnClose.current = isListed;

  // What the page looked like when the sheet opened, to report one edit on close.
  const openedWith = useRef<SectionLayout<ProfileSectionId> | null>(null);
  useEffect(() => {
    if (visible) {
      openedWith.current = profileSectionsStore.getLayout();
      return;
    }
    const before = openedWith.current;
    openedWith.current = null;
    const after = profileSectionsStore.getLayout();
    if (before && !isSameSectionLayout(before, after)) {
      trackProfileSectionsEdited(describeProfileSectionsEdit(before, after, isListedOnClose.current));
    }
  }, [visible]);
  const rows = useMemo<SectionLayoutRowModel<ProfileSectionId>[]>(
    () =>
      layout.order
        .filter(isListed)
        .map((id) => ({ id, label: labels[id], visible: layout.visible[id], movable: true })),
    [layout, labels, isListed],
  );
  const onVisibleChange = useCallback((sectionId: ProfileSectionId, nextVisible: boolean) => {
    profileSectionsStore.setVisible(sectionId, nextVisible);
  }, []);
  const onMove = useCallback(
    (sectionId: ProfileSectionId, direction: SectionMoveDirection): boolean => {
      const current = profileSectionsStore.getLayout();
      const moved = withProfileSectionMoved(current, sectionId, direction, isListed);
      if (moved === current) {
        return false;
      }
      profileSectionsStore.apply(moved);
      return true;
    },
    [isListed],
  );

  const canShowAll = rows.some((row) => !row.visible);
  const canHideAll = rows.some((row) => row.visible);
  const canRestoreDefaults = !isDefaultProfileLayout(layout);
  const setAll = useCallback(
    (nextVisible: boolean) => {
      hapticSelection();
      profileSectionsStore.setAllVisible(nextVisible, isListed);
    },
    [isListed],
  );
  const showAllLabel = tCommon('mobile.settings.climbDrawer.showAll');
  const hideAllLabel = tCommon('mobile.settings.climbDrawer.hideAll');
  const actions = useMemo<[SectionLayoutSheetAction, SectionLayoutSheetAction]>(
    () => [
      { label: showAllLabel, onPress: () => setAll(true), disabled: !canShowAll, testID: 'profile-sections-show-all' },
      { label: hideAllLabel, onPress: () => setAll(false), disabled: !canHideAll, testID: 'profile-sections-hide-all' },
    ],
    [showAllLabel, hideAllLabel, setAll, canShowAll, canHideAll],
  );
  const restoreLabel = tCommon('mobile.settings.homeSections.restoreDefaults');
  const restoreAction = useMemo<SectionLayoutSheetAction>(
    () => ({
      label: restoreLabel,
      onPress: () => {
        hapticSelection();
        profileSectionsStore.restoreDefaults();
      },
      disabled: !canRestoreDefaults,
      testID: 'profile-sections-restore-defaults',
    }),
    [restoreLabel, canRestoreDefaults],
  );

  const description = t('mobile.profileSummary.edit.description');
  // In the list, not pinned, as on Home: at the largest text a pinned intro would crowd out the switches.
  const listIntro = useMemo(
    () => (
      <View style={sectionLayoutSheetStyles.listIntro}>
        <SectionLayoutSheetIntro description={description} actions={actions} />
      </View>
    ),
    [description, actions],
  );
  const guidance = tCommon('mobile.settings.homeSections.footer');
  // Only your own Profile has this sheet, and someone else's profile always draws the default layout,
  // so hiding a section here never hides it from a visitor.
  const footnote = t('mobile.profileSummary.edit.footnote');
  const listFooter = useMemo(
    () => <SectionLayoutSheetFooter guidance={guidance} note={footnote} restoreDefaults={restoreAction} />,
    [guidance, footnote, restoreAction],
  );
  return (
    <SectionLayoutSheetFrame
      visible={visible}
      onClose={onClose}
      onPresented={onPresented}
      title={t('mobile.profileSummary.edit.sections')}
    >
      <SectionLayoutSheetList
        rows={rows}
        onVisibleChange={onVisibleChange}
        onMove={onMove}
        ListHeaderComponent={listIntro}
        ListFooterComponent={listFooter}
      />
    </SectionLayoutSheetFrame>
  );
});
