'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Avatar from '@mui/material/Avatar';
import AvatarGroup from '@mui/material/AvatarGroup';
import Chip from '@mui/material/Chip';
import Skeleton from '@mui/material/Skeleton';
import TimerOutlined from '@mui/icons-material/TimerOutlined';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import FlashOnOutlined from '@mui/icons-material/FlashOnOutlined';
import CheckCircleOutlineOutlined from '@mui/icons-material/CheckCircleOutlineOutlined';
import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import PersonOutlined from '@mui/icons-material/PersonOutlined';
import FitnessCenterOutlined from '@mui/icons-material/FitnessCenterOutlined';
import { workoutHeadlineText } from '@boardsesh/workout-summary';
import type { SessionWorkoutHeadlineResult } from '@boardsesh/graphql/operations/session-workouts';
import LocaleLink from '@/app/components/i18n/locale-link';
import type { SessionFeedItem } from '@boardsesh/shared-schema';
import { CssBarChart } from '@/app/components/charts/css-bar-chart';
import { buildSessionGradeBars } from '@/app/components/charts/session-grade-bars';
import OutcomeDoughnut from '@/app/components/charts/outcome-doughnut';
import VoteButton from '@/app/components/social/vote-button';
import FeedCommentButton from '@/app/components/social/feed-comment-button';
import { themeTokens } from '@/app/theme/theme-config';
import { getGradeColor, getGradeTextColor } from '@/app/lib/grade-colors';
import { useGradeFormat } from '@/app/hooks/use-grade-format';
import { generateSessionName } from '@/app/lib/session-utils';

type SessionFeedCardProps = {
  session: SessionFeedItem;
  /** "Workout · 4x4 at V4 · 3 blocks" when the session followed a workout (#6903). */
  workoutHeadline?: SessionWorkoutHeadlineResult | null;
};

function WorkoutHeadlineLine({ headline }: { headline: SessionWorkoutHeadlineResult }) {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();
  const mainTargetGrade = headline.mainTargetGrade
    ? (formatGrade(headline.mainTargetGrade, headline.mainTargetBoardType) ?? headline.mainTargetGrade)
    : null;
  return (
    <Box data-testid="session-feed-workout" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}>
      <FitnessCenterOutlined sx={{ fontSize: 14 }} color="action" />
      <Typography variant="caption" color="text.secondary" noWrap>
        {workoutHeadlineText({ ...headline, mainTargetGrade }, t)}
      </Typography>
    </Box>
  );
}

function formatDuration(minutes: number): string {
  if (minutes < 60) {
    return `${minutes}min`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}min` : `${hours}h`;
}

function formatRelativeTime(isoString: string): string {
  const now = Date.now();
  const then = new Date(isoString).getTime();
  const diff = now - then;

  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }

  return new Date(isoString).toLocaleDateString();
}

export default function SessionFeedCard({ session, workoutHeadline = null }: SessionFeedCardProps) {
  const { t } = useTranslation('feed');
  const { formatGrade, loaded: gradeFormatLoaded } = useGradeFormat();

  const {
    sessionId,
    sessionName,
    participants,
    totalSends,
    totalFlashes,
    totalAttempts,
    tickCount,
    gradeDistribution,
    boardTypes,
    hardestGrade,
    firstTickAt,
    lastTickAt,
    durationMinutes,
    goal,
    notes,
    upvotes,
    downvotes,
    commentCount,
    socialEntityType,
    socialEntityId,
  } = session;

  const primaryParticipant = participants[0] ?? null;
  const isMultiUser = participants.length > 1;

  const displayName = sessionName || generateSessionName(firstTickAt, boardTypes);

  const hardestGradeColor = getGradeColor(hardestGrade);
  const hardestGradeTextColor = getGradeTextColor(hardestGradeColor);

  const gradeBars = React.useMemo(
    () => buildSessionGradeBars(gradeDistribution, formatGrade),
    [gradeDistribution, formatGrade],
  );

  return (
    <Card
      data-testid="activity-feed-item"
      sx={{
        transition: `box-shadow ${themeTokens.transitions.normal}`,
        '&:hover': {
          boxShadow: themeTokens.shadows.md,
        },
      }}
    >
      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
        {/* Header: Avatar(s) + name(s) + time + duration */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
          {isMultiUser ? (
            <AvatarGroup max={3} sx={{ '& .MuiAvatar-root': { width: 28, height: 28, fontSize: 12 } }}>
              {participants.map((p) => (
                <Avatar
                  key={p.userId}
                  src={p.avatarUrl ?? undefined}
                  component={LocaleLink}
                  href={`/profile/${p.userId}`}
                  onClick={(e: React.MouseEvent) => e.stopPropagation()}
                  sx={{ width: 28, height: 28, cursor: 'pointer' }}
                >
                  {!p.avatarUrl && <PersonOutlined sx={{ fontSize: 14 }} />}
                </Avatar>
              ))}
            </AvatarGroup>
          ) : (
            <Avatar
              src={primaryParticipant?.avatarUrl ?? undefined}
              {...(primaryParticipant ? { component: LocaleLink, href: `/profile/${primaryParticipant.userId}` } : {})}
              onClick={(e: React.MouseEvent) => e.stopPropagation()}
              sx={{ width: 32, height: 32, cursor: primaryParticipant ? 'pointer' : 'default' }}
            >
              {!primaryParticipant?.avatarUrl && <PersonOutlined sx={{ fontSize: 16 }} />}
            </Avatar>
          )}

          <Box sx={{ minWidth: 0 }}>
            <Typography
              variant="body2"
              fontWeight={600}
              noWrap
              {...(primaryParticipant ? { component: LocaleLink, href: `/profile/${primaryParticipant.userId}` } : {})}
              onClick={(e: React.MouseEvent) => e.stopPropagation()}
              sx={{
                textDecoration: 'none',
                color: 'text.primary',
                cursor: primaryParticipant ? 'pointer' : 'default',
              }}
            >
              {isMultiUser
                ? participants.map((p) => p.displayName || 'Climber').join(', ')
                : primaryParticipant?.displayName || 'Climber'}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Typography variant="caption" color="text.secondary">
                {formatRelativeTime(lastTickAt)}
              </Typography>
              {durationMinutes != null && durationMinutes > 0 && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                  <TimerOutlined sx={{ fontSize: 12, color: 'text.secondary' }} />
                  <Typography variant="caption" color="text.secondary">
                    {formatDuration(durationMinutes)}
                  </Typography>
                </Box>
              )}
            </Box>
          </Box>

          {/* Session title — prominent, right-aligned */}
          <Typography
            variant="subtitle2"
            fontWeight={600}
            noWrap
            sx={{ ml: 'auto', flexShrink: 1, minWidth: 0, textAlign: 'right' }}
          >
            {displayName}
          </Typography>
        </Box>

        {/* Clickable body that links to session detail */}
        <Box
          component={LocaleLink}
          href={`/session/${sessionId}`}
          sx={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
        >
          {workoutHeadline && <WorkoutHeadlineLine headline={workoutHeadline} />}

          {/* Goal */}
          {goal && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}>
              <FlagOutlined sx={{ fontSize: 14 }} color="action" />
              <Typography variant="caption" color="text.secondary" noWrap>
                {goal}
              </Typography>
            </Box>
          )}

          {/* Recap notes (clamped to two lines) */}
          {notes && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{
                mb: 1,
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: 2,
                overflow: 'hidden',
              }}
            >
              {notes}
            </Typography>
          )}

          {/* Stats row */}
          <Box sx={{ display: 'flex', gap: 0.5, mb: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            {totalFlashes > 0 && (
              <Chip
                icon={<FlashOnOutlined />}
                label={`${totalFlashes} flash${totalFlashes !== 1 ? 'es' : ''}`}
                size="small"
                sx={{
                  borderRadius: themeTokens.borderRadius.full,
                  bgcolor: themeTokens.colors.amber,
                  color: '#000',
                  '& .MuiChip-icon': { color: 'inherit' },
                }}
              />
            )}
            {/* totalSends includes flashes — subtract to avoid double-counting */}
            {totalSends - totalFlashes > 0 && (
              <Chip
                icon={<CheckCircleOutlineOutlined />}
                label={`${totalSends - totalFlashes} send${totalSends - totalFlashes !== 1 ? 's' : ''}`}
                size="small"
                sx={{
                  borderRadius: themeTokens.borderRadius.full,
                  bgcolor: 'var(--color-success-bg)',
                  color: 'var(--color-success)',
                  '& .MuiChip-icon': { color: 'inherit' },
                }}
              />
            )}
            {totalAttempts > 0 && (
              <Chip
                icon={<ErrorOutlineOutlined />}
                label={`${totalAttempts} attempt${totalAttempts !== 1 ? 's' : ''}`}
                size="small"
                sx={{
                  borderRadius: themeTokens.borderRadius.full,
                  bgcolor: 'var(--neutral-50)',
                }}
              />
            )}
            {hardestGrade &&
              (gradeFormatLoaded ? (
                <Chip
                  label={formatGrade(hardestGrade) ?? hardestGrade}
                  size="small"
                  sx={{
                    borderRadius: themeTokens.borderRadius.full,
                    bgcolor: hardestGradeColor || 'var(--neutral-200)',
                    color: hardestGradeTextColor,
                    fontWeight: 600,
                  }}
                />
              ) : (
                <Skeleton
                  variant="rounded"
                  width={40}
                  height={24}
                  sx={{ borderRadius: themeTokens.borderRadius.full }}
                />
              ))}
          </Box>

          {/* Grade chart (compact) + outcome doughnut on desktop */}
          {gradeDistribution.length > 0 && (
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                mb: 1,
                '@media (min-width: 768px)': {
                  flexDirection: 'row',
                  alignItems: 'stretch',
                  gap: 1,
                },
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <CssBarChart
                  bars={gradeBars}
                  height={80}
                  mobileHeight={60}
                  showLegend={false}
                  gap={2}
                  ariaLabel="Session grade distribution"
                />
              </Box>
              <Box
                sx={{
                  display: 'none',
                  '@media (min-width: 768px)': {
                    display: 'block',
                    flex: '0 0 120px',
                  },
                }}
              >
                <OutcomeDoughnut
                  flashes={totalFlashes}
                  sends={totalSends}
                  attempts={totalAttempts}
                  height={100}
                  compact
                />
              </Box>
            </Box>
          )}

          {/* Board types + climb count */}
          {boardTypes.length > 0 && (
            <Box sx={{ display: 'flex', gap: 0.5, mb: 1, alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">
                {boardTypes.map((bt) => bt.charAt(0).toUpperCase() + bt.slice(1)).join(', ')}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                {t('sessionFeedCard.climbCount', { count: tickCount })}
              </Typography>
            </Box>
          )}
        </Box>
      </CardContent>

      {/* Social row */}
      <Box sx={{ display: 'flex', alignItems: 'center', px: 1.5, pb: 1, gap: 1 }}>
        {/* A day-grouped row has no session row of its own, so the resolver hangs its
            social on the day's hardest tick and reports that via socialEntityType /
            socialEntityId. Hard-coding "session" here posts a `daily:...` id that
            validateEntityExists rejects, so voting and commenting fail outright. */}
        <VoteButton
          entityType={socialEntityType}
          entityId={socialEntityId}
          initialUpvotes={upvotes}
          initialDownvotes={downvotes}
          likeOnly
        />
        <FeedCommentButton entityType={socialEntityType} entityId={socialEntityId} commentCount={commentCount} />
      </Box>
    </Card>
  );
}
