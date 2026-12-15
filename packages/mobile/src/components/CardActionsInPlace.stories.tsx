// The real cards whose buttons go through CardActionRow, in the app's copy, for
// before/after captures of the trailing action row. `CardActionRow.stories.tsx`
// has the row on its own (one action, two, a long German label, XXXL).
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { StoryModule } from '../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../dev/stories/StoryPage';
import { spacing } from '../theme/tokens';
import { BoardSummaryCardView } from './boards/BoardSummaryCard';
import { GymClaimCardBlock } from './gym-page/GymPageSections';
import type { GymPageActions } from './gym-page/GymPageSections';
import { LocationAskCard } from './location/LocationAskCard';
import { ClimberLogsFollowNobody } from './play-drawer/ClimberLogsSection';
import { PlaylistPublishNudgeCardView } from './playlist/PlaylistPublishNudgeCard';
import { SessionRecapCardView } from './session/SessionRecapCardView';
import { BoardLinkPromptView } from './you/BoardLinkPrompt';

const noop = () => {};
const askAgain = async () => 'ask' as const;
const allow = async () => 'granted' as const;
const GYM_ACTIONS: GymPageActions = {
  onOpenAddress: noop,
  onClaim: noop,
  onSignIn: noop,
  onStartRow: noop,
  onStaffTool: noop,
  onInfoRow: noop,
  onSetUpBoard: noop,
  onRetryBoards: noop,
  onReport: noop,
};

function ProfilePage() {
  const { t } = useTranslation('you');
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Board link: Kilter</StoryPageLabel>
      <View style={styles.top}>
        <BoardLinkPromptView
          title={t('mobile.boardLink.title', { boardName: 'Kilter' })}
          body={t('mobile.boardLink.body', { boardName: 'Kilter' })}
          cta={t('mobile.boardLink.cta', { boardName: 'Kilter' })}
          dismissLabel={t('mobile.boardLink.dismiss')}
          onOpen={noop}
          onDismiss={noop}
        />
      </View>
      <StoryPageLabel>Board link: MoonBoard</StoryPageLabel>
      <View style={styles.top}>
        <BoardLinkPromptView
          title={t('mobile.boardLink.moonboardTitle')}
          body={t('mobile.boardLink.moonboardBody')}
          cta={t('mobile.boardLink.moonboardCta')}
          dismissLabel={t('mobile.boardLink.dismiss')}
          onOpen={noop}
          onDismiss={noop}
        />
      </View>
    </StoryPage>
  );
}

function DiscoverPage() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Private playlist</StoryPageLabel>
      <View style={styles.inset}>
        <PlaylistPublishNudgeCardView name="Tuesday circuit" onMakePublic={noop} onNotNow={noop} />
      </View>
      <StoryPageLabel>Location ask</StoryPageLabel>
      <LocationAskCard
        surface="board_picker"
        permission="ask"
        onAllow={allow}
        onRecheck={askAgain}
        style={styles.inset}
      />
    </StoryPage>
  );
}

function SessionPage() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Session notes, editing</StoryPageLabel>
      <View style={styles.inset}>
        <SessionRecapCardView
          editable
          isEditing
          draft="Felt strong on the crimps."
          pending={false}
          error={false}
          onChangeDraft={noop}
          onEdit={noop}
          onCancel={noop}
          onSave={noop}
        />
      </View>
      <StoryPageLabel>No board yet</StoryPageLabel>
      <View style={styles.inset}>
        <BoardSummaryCardView
          thumbnail={null}
          onBrowseClimbs={noop}
          onChangeBoard={noop}
          onRetry={noop}
          hasNoBoard
          isRestoreError={false}
          board={null}
        />
      </View>
      <StoryPageLabel>Climbers: follows nobody</StoryPageLabel>
      <View style={styles.inset}>
        <ClimberLogsFollowNobody onFindClimbers={noop} />
      </View>
    </StoryPage>
  );
}

function GymPage() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Claim this gym</StoryPageLabel>
      <GymClaimCardBlock card="claim" gymName="Blochaus" actions={GYM_ACTIONS} />
      <StoryPageLabel>Claim denied</StoryPageLabel>
      <GymClaimCardBlock card="denied" gymName="Blochaus" actions={GYM_ACTIONS} />
    </StoryPage>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  // BoardLinkPrompt draws its own gutter.
  top: { paddingTop: spacing[2] },
});

const stories: StoryModule = {
  title: 'Velvet / Card actions in place',
  stories: {
    profile: { name: 'Profile: board link', layout: 'fullscreen', render: () => <ProfilePage /> },
    discover: { name: 'Discover and boards', layout: 'fullscreen', render: () => <DiscoverPage /> },
    session: { name: 'Session', layout: 'fullscreen', render: () => <SessionPage /> },
    gym: { name: 'Gym page', layout: 'fullscreen', render: () => <GymPage /> },
  },
};
export default stories;
