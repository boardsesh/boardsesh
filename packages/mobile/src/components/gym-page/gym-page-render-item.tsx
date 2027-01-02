import { useCallback, type ComponentProps } from 'react';
import type { Gym } from '@boardsesh/shared-schema';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import type { GymPageItem, GymPageViewModel } from './gym-page-view-model';
import { GymBoardRow } from './GymBoardRow';
import { GymCompsSection } from './GymCompsSection';
import { GymPageWifiSection } from './GymPageWifi';
import { GymPageNoticeSection, type GymPageNoticeActions } from './GymPageNotice';
import { GymPagePicksSection, type GymPagePicksProps } from './GymPagePicks';
import {
  GymBoardsEmpty,
  GymBoardsError,
  GymBoardsHeader,
  GymBoardsLoading,
  GymClaimCardBlock,
  GymInfoSection,
  GymPageTopBlock,
  GymReportSection,
  GymStaffToolsSection,
  GymStartHereSection,
  type GymPageActions,
} from './GymPageSections';

export type GymPageListItem = GymPageItem<DiscoveryBoardItem>;

type GymBoardRowProps = ComponentProps<typeof GymBoardRow>;

interface GymPageRenderItemInputs {
  gym: Gym;
  model: GymPageViewModel;
  canOpenAddress: boolean;
  actions: GymPageActions;
  boardMenu: GymBoardRowProps['menu'];
  onPressBoard: GymBoardRowProps['onPress'];
  /** "New here?" (`useGymPagePicks`). */
  picks: GymPagePicksProps;
  noticeActions: GymPageNoticeActions;
}

/** The gym page's list row renderer: one section component per item kind. */
export function useGymPageRenderItem({
  gym,
  model,
  canOpenAddress,
  actions,
  boardMenu,
  onPressBoard,
  picks,
  noticeActions,
}: GymPageRenderItemInputs) {
  const { onStaffTool } = actions;
  const editWifi = useCallback(() => onStaffTool('guestWifi'), [onStaffTool]);
  return useCallback(
    ({ item }: { item: GymPageListItem }) => {
      switch (item.kind) {
        case 'top':
          return <GymPageTopBlock gym={gym} model={model} canOpenAddress={canOpenAddress} actions={actions} />;
        case 'notice':
          return <GymPageNoticeSection notice={item.notice} {...noticeActions} />;
        case 'gym-picks':
          return <GymPagePicksSection section={item} {...picks} />;
        case 'start':
          return <GymStartHereSection rows={item.rows} actions={actions} />;
        case 'comps':
          return <GymCompsSection gymUuid={gym.uuid} canCreate={model.staffRole !== null} />;
        case 'wifi':
          return <GymPageWifiSection wifi={item.wifi} onEdit={editWifi} />;
        case 'boardsHeader':
          return <GymBoardsHeader count={item.count} />;
        case 'board':
          return <GymBoardRow item={item.board} position={item.position} menu={boardMenu} onPress={onPressBoard} />;
        case 'boardsLoading':
          return <GymBoardsLoading />;
        case 'boardsError':
          return <GymBoardsError actions={actions} />;
        case 'boardsEmpty':
          return <GymBoardsEmpty actions={actions} />;
        case 'staff':
          return <GymStaffToolsSection shareTools={item.shareTools} tools={item.tools} actions={actions} />;
        case 'info':
          return <GymInfoSection gym={gym} rows={item.rows} actions={actions} />;
        case 'claim':
          return <GymClaimCardBlock card={item.card} gymName={gym.name} actions={actions} />;
        case 'report':
          return <GymReportSection actions={actions} />;
      }
    },
    [gym, model, canOpenAddress, actions, boardMenu, onPressBoard, picks, noticeActions, editWifi],
  );
}
