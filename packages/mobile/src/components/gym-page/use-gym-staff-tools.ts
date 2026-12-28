import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import { useGymShareAction } from '../../hooks/use-gym-share-action';
import { WEB_BASE_URL } from '../../lib/env';
import { buildGymManageUrl, buildGymPosterUrl } from '../../lib/gym-manage-url';
import { hapticSelection } from '../../lib/haptics';
import { buildHelpUrl } from '../../lib/help-url';
import { gymAnalyticsHref, type GymPageStack } from './gym-page-route';
import { isGymPageExternalUrl, type GymStaffTool } from './gym-page-view-model';

type OpenExternal = (url: string | null, isValid: (candidate: string) => boolean) => Promise<void>;

const isWebUrl = (url: string) => url.startsWith(WEB_BASE_URL);

/**
 * The staff rows' handler: "Get climbers here" (share the page, its QR poster,
 * the docs guide) and "Run your gym" (details and analytics in the app, boards
 * and TVs on the website). `openManage` is shared with "Start here".
 */
export function useGymStaffTools({
  gym,
  stack,
  openExternal,
  editGym,
}: {
  gym: Pick<Gym, 'uuid' | 'name' | 'slug' | 'isPublic'>;
  stack: GymPageStack;
  openExternal: OpenExternal;
  editGym: () => void;
}) {
  const router = useRouter();
  const { i18n } = useTranslation('boards');
  const language = i18n.resolvedLanguage ?? i18n.language;
  // Null for a gym nobody else can open; its Share row is hidden then.
  const shareGym = useGymShareAction(gym);
  const posterUrl = buildGymPosterUrl(gym);

  const openManage = useCallback(
    (tab: 'boards' | 'kiosks') => void openExternal(buildGymManageUrl(gym.slug ?? gym.uuid, tab), isWebUrl),
    [openExternal, gym.slug, gym.uuid],
  );

  const onStaffTool = useCallback(
    (tool: GymStaffTool) => {
      switch (tool) {
        case 'share':
          shareGym?.();
          return;
        case 'poster':
          void openExternal(posterUrl, isWebUrl);
          return;
        case 'guide':
          void openExternal(buildHelpUrl('share-your-gym', language), isGymPageExternalUrl);
          return;
        case 'editDetails':
          editGym();
          return;
        case 'insights':
          hapticSelection();
          router.push(gymAnalyticsHref(gym.uuid, stack));
          return;
        case 'nearbyBoards':
          openManage('boards');
          return;
        case 'kiosks':
          openManage('kiosks');
          return;
      }
    },
    [shareGym, openExternal, posterUrl, language, editGym, router, gym.uuid, stack, openManage],
  );

  return { openManage, onStaffTool };
}
