import React from 'react';
import Box from '@mui/material/Box';
import FitnessCenterOutlined from '@mui/icons-material/FitnessCenterOutlined';
import PersonOutlined from '@mui/icons-material/PersonOutlined';
import PeopleOutlined from '@mui/icons-material/PeopleOutlined';
import ChatBubbleOutlined from '@mui/icons-material/ChatBubbleOutlineOutlined';
import type { Gym } from '@boardsesh/shared-schema';
import GymStatChip from '@/app/components/gym-entity/gym-stat-chip';
import type { TFunction } from 'i18next';

type GymPageStatsProps = {
  gym: Pick<Gym, 'memberCount' | 'followerCount' | 'commentCount'>;
  /** The boards this viewer can see, not the gym's stored count. */
  boardCount: number;
  /** The server page's `boards` namespace translator. */
  tBoards: TFunction<'boards'>;
};

// A function of its own, with the parameter typed by namespace, so the i18n
// orphan check can tell these keys are in `boards`.
function statLabels(t: TFunction<'boards'>, boardCount: number, gym: GymPageStatsProps['gym']) {
  return {
    boards: t('gymEntity.stats.boards', { count: boardCount }),
    members: t('gymEntity.stats.members', { count: gym.memberCount }),
    followers: t('gymEntity.stats.followers', { count: gym.followerCount }),
    comments: t('gymEntity.stats.comments', { count: gym.commentCount }),
  };
}

/** The gym page's row of counts. A zero is left out rather than shown. */
export default function GymPageStats({ gym, boardCount, tBoards }: GymPageStatsProps) {
  const labels = statLabels(tBoards, boardCount, gym);
  return (
    <Box sx={{ display: 'flex', gap: 2.5, flexWrap: 'wrap', mb: 3 }}>
      {boardCount > 0 && (
        <GymStatChip icon={<FitnessCenterOutlined sx={{ fontSize: 18 }} />} value={boardCount} label={labels.boards} />
      )}
      {gym.memberCount > 0 && (
        <GymStatChip icon={<PersonOutlined sx={{ fontSize: 18 }} />} value={gym.memberCount} label={labels.members} />
      )}
      {gym.followerCount > 0 && (
        <GymStatChip
          icon={<PeopleOutlined sx={{ fontSize: 18 }} />}
          value={gym.followerCount}
          label={labels.followers}
        />
      )}
      {gym.commentCount > 0 && (
        <GymStatChip
          icon={<ChatBubbleOutlined sx={{ fontSize: 18 }} />}
          value={gym.commentCount}
          label={labels.comments}
        />
      )}
    </Box>
  );
}
