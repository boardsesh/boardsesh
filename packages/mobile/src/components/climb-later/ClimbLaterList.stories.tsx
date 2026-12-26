import { useNavigation } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/queue';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { StoryClimbArtObserverProvider, renderStoryClimbContent } from '../../dev/stories/StoryClimbRow';
import { StoryBoardFixtureContext, type StoryBoardPresentation } from '../../dev/stories/story-board-fixture';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { toQueueClimbs, toSchemaClimb } from '../../lib/climb-types';
import { smartPlaylistByType, smartPlaylistCoverId } from '../../lib/smart-playlists';
import { ClimbListRowView, type ClimbListRowViewProps } from '../ClimbListRow';
import { iconMap } from '../icon-map';
import { PlaylistDetailPresentation } from '../playlist/PlaylistDetailPresentation';
import { ClimbLaterListMenu } from './ClimbLaterListMenu';
import { ClimbLaterNotOnPhoneNote, useClimbLaterEmptyState } from './climb-later-notes';

const noop = () => {};
const identity = (children: ReactNode) => children;
const assetId = (climb: Climb) => climb.uuid;

const HOMEWALL: StoryBoardPresentation = { ...STORY_BOARDS['kilter-homewall-7x10'], label: 'Kilter Homewall 7x10' };
const TENSION: StoryBoardPresentation = { ...STORY_BOARDS['tension-2-mirror'], label: 'Tension Board 2 Mirror' };

/** A saved climb as its row draws it: its board, the angle it was saved at, and whether it is sent. */
type SavedStoryClimb = { climb: Climb; presentation: StoryBoardPresentation; savedAngle: number; isSent?: boolean };

const homewallClimbs = toQueueClimbs(HOMEWALL.climbs);
const tensionClimb = toQueueClimbs(TENSION.climbs)[0];

/** On the climber's Homewall at its own angle, on a Tension Board, and on the Homewall at another angle. */
const THREE: SavedStoryClimb[] = [
  { climb: homewallClimbs[0], presentation: HOMEWALL, savedAngle: HOMEWALL.board.angle },
  { climb: tensionClimb, presentation: TENSION, savedAngle: 25 },
  { climb: homewallClimbs[1 % homewallClimbs.length], presentation: HOMEWALL, savedAngle: 20 },
];
/** The first and the second of them sent, where they were. */
const SOME_SENT = THREE.map((saved, index) => ({ ...saved, isSent: index < 2 }));
const SIXTY: SavedStoryClimb[] = Array.from({ length: 60 }, (_, index) => {
  const saved = THREE[index % THREE.length];
  return { ...saved, climb: { ...saved.climb, uuid: `${saved.climb.uuid}-${index}` } };
});

function useRowDetail() {
  const { t } = useTranslation('playlists');
  return ({ presentation, savedAngle, isSent }: SavedStoryClimb): string | undefined => {
    const savedAt = t('library.smart.climbLater.savedAt', { angle: savedAngle });
    const parts = isSent ? [t('library.smart.climbLater.sent')] : [];
    if (presentation !== HOMEWALL || savedAngle !== presentation.board.angle) {
      parts.push(savedAt);
    }
    if (presentation !== HOMEWALL) {
      parts.push('Tension');
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
  };
}

function SavedRow({ saved }: { saved: SavedStoryClimb }) {
  const { t } = useTranslation('common');
  const detail = useRowDetail()(saved);
  const menu: ClimbListRowViewProps['menu'] = {
    rows: [{ id: 'climbLater', label: t('climbLater.remove'), systemIcon: iconMap['saved.fill'].ios, run: noop }],
    onSelectIndex: noop,
    menuKey: 'climb-later-story-row',
    accessibilityActions: [],
    onAccessibilityAction: noop,
  };
  return (
    <ClimbListRowView
      {...saved.presentation.board}
      climb={toSchemaClimb(saved.climb)}
      onPress={noop}
      quickActionsEnabled
      showMoreButton
      thumbnailEnabled
      renderContent={(args) => renderStoryClimbContent({ ...args, subtitleDetailParts: detail ? [detail] : undefined })}
      menu={menu}
    />
  );
}

type ClimbLaterStoryProps = StoryRenderControls & {
  saves?: readonly SavedStoryClimb[];
  notOnPhoneCount?: number;
};

const NO_SAVES: readonly SavedStoryClimb[] = [];

function ClimbLaterStory({ onReady, onError, saves = NO_SAVES, notOnPhoneCount = 0 }: ClimbLaterStoryProps) {
  const { t } = useTranslation('playlists');
  const navigation = useNavigation();
  const preset = smartPlaylistByType('CLIMB_LATER');
  const { onDisplayed, onViewableItemsChanged } = useVisibleArtReadiness(assetId, onReady);
  const emptyState = useClimbLaterEmptyState({ notOnPhoneCount });
  const setHeaderOptions = useCallback(
    (options: Record<string, unknown>) => navigation.setOptions(options),
    [navigation],
  );
  const canClear = saves.length + notOnPhoneCount > 0;
  const hasSent = saves.some(({ isSent }) => isSent);
  const actions = useCallback(
    () => (canClear ? <ClimbLaterListMenu hasSent={hasSent} onClear={noop} /> : null),
    [canClear, hasSent],
  );
  const renderItem = useCallback(({ index }: { index: number }) => <SavedRow saved={saves[index]} />, [saves]);
  const bottomInset = useStoryBottomInset();
  return (
    <StoryBoardFixtureContext.Provider value={HOMEWALL}>
      <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
        <PlaylistDetailPresentation
          hero={{
            name: t('library.smart.climbLater.title'),
            climbCount: saves.length,
            color: preset?.color,
            coverId: smartPlaylistCoverId('CLIMB_LATER'),
            icon: preset?.icon,
          }}
          actions={actions}
          noticeSlot={
            saves.length > 0 && notOnPhoneCount > 0 ? <ClimbLaterNotOnPhoneNote count={notOnPhoneCount} /> : null
          }
          climbs={saves.map((saved) => saved.climb)}
          renderBoard={HOMEWALL.board}
          isLoading={false}
          isFetchingNextPage={false}
          hasNextPage={false}
          fetchNextPage={noop}
          onActivateClimb={noop}
          emptyMessage={emptyState.title}
          emptyIcon={emptyState.icon}
          emptyState={emptyState}
          onQueueAll={noop}
          renderItem={renderItem}
          onViewableItemsChanged={onViewableItemsChanged}
          isDragging={false}
          listPaddingBottom={bottomInset + 24}
          onBack={noop}
          setHeaderOptions={setHeaderOptions}
          wrapList={identity}
          loadingRows={null}
        />
      </StoryClimbArtObserverProvider>
    </StoryBoardFixtureContext.Provider>
  );
}

const page = { layout: 'fullscreen', tab: 'discover', tabRoot: false } as const;

const stories: StoryModule = {
  title: 'Discover / Climb later',
  stories: {
    one: {
      ...page,
      name: 'One climb saved',
      readiness: 'explicit',
      render: (controls) => <ClimbLaterStory {...controls} saves={THREE.slice(0, 1)} />,
    },
    three: {
      ...page,
      name: 'Three: your board, another board, and one saved at 20°',
      readiness: 'explicit',
      render: (controls) => <ClimbLaterStory {...controls} saves={THREE} />,
    },
    sixty: {
      ...page,
      name: 'Sixty climbs',
      readiness: 'explicit',
      render: (controls) => <ClimbLaterStory {...controls} saves={SIXTY} />,
    },
    empty: {
      ...page,
      name: 'Nothing saved',
      readiness: 'layout',
      render: (controls) => <ClimbLaterStory {...controls} />,
    },
    sent: {
      ...page,
      name: 'Two of three sent: they stay where they were, and the menu can take them off',
      readiness: 'explicit',
      render: (controls) => <ClimbLaterStory {...controls} saves={SOME_SENT} />,
    },
    offline: {
      ...page,
      name: 'No signal: two climbs here, five on boards this phone has no copy of',
      readiness: 'explicit',
      render: (controls) => <ClimbLaterStory {...controls} saves={THREE.slice(0, 2)} notOnPhoneCount={5} />,
    },
    'offline-none': {
      ...page,
      name: 'No signal, and none of the boards are on this phone',
      readiness: 'layout',
      render: (controls) => <ClimbLaterStory {...controls} notOnPhoneCount={5} />,
    },
  },
};
export default stories;
