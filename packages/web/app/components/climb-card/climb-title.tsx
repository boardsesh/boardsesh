'use client';

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import ClimbIcons from './climb-icons';
import GradeChip from './grade-chip';
import MarqueeText from './marquee-text';
import { themeTokens } from '@/app/theme/theme-config';
import { formatSends, formatQuality } from '@/app/lib/format-climb-stats';
import { useGradeFormat } from '@/app/hooks/use-grade-format';
import { resolveAnyFeetLabel, resolveMoonBoardMethodLabel } from '@/app/lib/climb-method';
import { getMoonBoardMethod, isAnyFeet, isCampus } from '@boardsesh/shared-schema';

export type ClimbTitleData = {
  name?: string;
  difficulty?: string | null;
  quality_average?: string | null;
  benchmark_difficulty?: string | null;
  angle?: number | string;
  setter_username?: string;
  ascensionist_count?: number;
  is_draft?: boolean | null;
  communityGrade?: string | null;
  is_no_match?: boolean | null;
  characteristics?: string[] | null;
};

export type ClimbTitleProps = {
  climb?: ClimbTitleData | null;
  /** Show angle after difficulty/quality */
  showAngle?: boolean;
  /** Show setter and ascent count */
  showSetterInfo?: boolean;
  /** Custom element to render after the name (e.g., AscentStatus) */
  nameAddon?: React.ReactNode;
  /** Custom element to render on the far right (e.g., AscentStatus in play view) */
  rightAddon?: React.ReactNode;
  /** Use ellipsis for text overflow */
  ellipsis?: boolean;
  /** Additional className for the container */
  className?: string;
  /** Layout mode: 'stacked' (default) puts grade below name, 'horizontal' puts grade beside name */
  layout?: 'stacked' | 'horizontal';
  /** Center the content (useful for QueueControlBar) */
  centered?: boolean;
  /** Font size for the climb name. Use a design token, e.g. themeTokens.typography.fontSize.lg */
  titleFontSize?: number;
  /** Grade position: 'inline' (default) keeps grade in subtitle, 'right' floats colorized grade to the far right.
   *  When 'right', renders name + stars/setter on left and large colorized V-grade on right. Overrides layout prop. */
  gradePosition?: 'inline' | 'right';
  /** When true, shows a heart indicator in the byline */
  favorited?: boolean;
  /** When true, shows a "no matching" icon next to the climb name */
  isNoMatch?: boolean;
  /** When provided, replaces the computed subtitle in `gradePosition='right'` mode.
   *  Used by logbook items to show ascent-specific info (time ago, status, etc.). */
  subtitleOverride?: React.ReactNode;
  /** When true, the climb name marquees if it overflows. Used for the "active" climb
   *  (selected list item, current queue climb, drawer/detail header). */
  isActive?: boolean;
  /** Render the grade in the default format instead of a Skeleton while the reader's stored
   *  preference is still loading. That preference lives in IndexedDB and only resolves in an
   *  effect, so on the server the Skeleton is all there is — crawlable surfaces set this so
   *  the HTML carries a grade, the single most-searched climb attribute. A reader who picked
   *  Font (or both) sees the V-grade for one frame before it swaps. */
  showGradeWhileLoading?: boolean;
  /** How `gradePosition='right'` draws the grade: coloured text (default), or a chip
   *  filled with the grade colour, the way the app's climb rows draw it. */
  gradeDisplay?: 'text' | 'chip';
};

// --- Static sx objects hoisted to module scope (no reactive deps) ---

const noClimbSx = {
  fontSize: themeTokens.typography.fontSize.sm,
  fontWeight: themeTokens.typography.fontWeight.bold,
} as const;

const textOverflowSx = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
} as const;

const subtitleSx = {
  fontSize: themeTokens.typography.fontSize.xs,
  fontWeight: themeTokens.typography.fontWeight.normal,
} as const;

const subtitleEllipsisSx = {
  ...subtitleSx,
  ...textOverflowSx,
} as const;

const italicSx = { fontStyle: 'italic' } as const;

const rowSx = {
  display: 'flex',
  alignItems: 'center',
  gap: `${themeTokens.spacing[2]}px`,
} as const;

const rowMinWidthSx = {
  ...rowSx,
  minWidth: 0,
} as const;

// gradePosition === 'right' layout
const rightContainerSx = {
  display: 'flex',
  alignItems: 'center',
  gap: `${themeTokens.spacing[2]}px`,
  width: '100%',
} as const;

const rightLeftColumnSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  flex: 1,
  minWidth: 0,
} as const;

const rightRightColumnSx = {
  display: 'flex',
  alignItems: 'center',
  gap: `${themeTokens.spacing[2]}px`,
  flexShrink: 0,
} as const;

// layout === 'horizontal'
const horizontalDefaultSx = {
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
} as const;

const horizontalCenteredSx = {
  display: 'flex',
  alignItems: 'center',
  position: 'relative',
  justifyContent: 'center',
} as const;

const horizontalCenterColumnDefaultSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: 0,
  minWidth: 0,
  alignItems: 'flex-start',
  flex: 1,
} as const;

const horizontalCenterColumnCenteredSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: 0,
  minWidth: 0,
  alignItems: 'center',
} as const;

const absoluteLeftSx = { position: 'absolute', left: 0 } as const;
const absoluteRightSx = { position: 'absolute', right: 0 } as const;

// default stacked layout
const stackedDefaultSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  alignItems: 'flex-start',
} as const;

const stackedCenteredSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  alignItems: 'center',
} as const;

/**
 * Reusable component for displaying climb title and info consistently across the app.
 * Used in ClimbCard, QueueControlBar, QueueListItem, and suggested items.
 */
const ClimbTitle: React.FC<ClimbTitleProps> = React.memo(
  ({
    climb,
    showAngle = false,
    showSetterInfo = false,
    nameAddon,
    rightAddon,
    ellipsis = true,
    className,
    layout = 'stacked',
    centered = false,
    titleFontSize,
    gradePosition = 'inline',
    favorited = false,
    isNoMatch = false,
    subtitleOverride,
    isActive = false,
    showGradeWhileLoading = false,
    gradeDisplay = 'text',
  }) => {
    const { t } = useTranslation('climbs');
    const { formatGrade, getGradeColor, loaded: gradeFormatLoaded } = useGradeFormat();

    const resolvedSubtitleSx = ellipsis ? subtitleEllipsisSx : subtitleSx;

    // Derived values — safe to compute even when climb is null (used after the guard below)
    const displayDifficulty = climb?.communityGrade || climb?.difficulty;
    const formattedGrade = formatGrade(displayDifficulty);
    const nameFontSize = titleFontSize ?? themeTokens.typography.fontSize.sm;
    const gradeColor = formattedGrade ? getGradeColor(displayDifficulty) : undefined;

    // ALL useMemo hooks must be called unconditionally (before any early return)
    const nameSx = useMemo(
      () => ({
        fontSize: nameFontSize,
        fontWeight: themeTokens.typography.fontWeight.bold,
        ...(ellipsis ? textOverflowSx : {}),
      }),
      [nameFontSize, ellipsis],
    );

    const largeGradeSx = useMemo(
      () => ({
        fontSize: nameFontSize,
        fontWeight: themeTokens.typography.fontWeight.bold,
        lineHeight: 1,
        color: gradeColor ?? 'text.secondary',
      }),
      [nameFontSize, gradeColor],
    );

    const setterSx = useMemo(
      () => ({
        ...resolvedSubtitleSx,
        fontStyle: climb?.is_draft ? ('italic' as const) : undefined,
      }),
      [resolvedSubtitleSx, climb?.is_draft],
    );

    const fallbackGradeSx = useMemo(
      () => ({
        fontSize: nameFontSize,
        fontWeight: themeTokens.typography.fontWeight.semibold,
        lineHeight: 1,
      }),
      [nameFontSize],
    );

    if (!climb) {
      return (
        <Typography variant="body2" component="span" sx={noClimbSx}>
          {t('card.title.noClimbSelected')}
        </Typography>
      );
    }

    const hasGrade = displayDifficulty && climb.quality_average && climb.quality_average !== '0';
    const resolvedIsNoMatch = isNoMatch || Boolean(climb.is_no_match);
    const methodLabel = resolveMoonBoardMethodLabel(climb.characteristics, t);
    const anyFeetLabel = resolveAnyFeetLabel(climb.characteristics, t);

    const renderDifficultyText = () => {
      if (hasGrade) {
        const baseText = `${displayDifficulty} ${formatQuality(climb.quality_average!)}★`;
        return showAngle ? `${baseText} @ ${climb.angle}°` : baseText;
      }
      const projectText = showAngle ? t('card.title.projectAtAngle', { angle: climb.angle }) : t('card.title.project');
      return (
        <Box component="span" sx={italicSx}>
          {projectText}
        </Box>
      );
    };

    const nameElement = (
      <MarqueeText active={isActive}>
        <Typography variant="body2" component="span" sx={nameSx}>
          {climb.name}
          <ClimbIcons
            benchmarkDifficulty={climb.benchmark_difficulty}
            isNoMatch={resolvedIsNoMatch}
            methodLabel={methodLabel}
            anyFeetLabel={anyFeetLabel}
          />
        </Typography>
      </MarqueeText>
    );

    const gradeElement = (
      <Typography variant="body2" component="span" color="text.secondary" sx={resolvedSubtitleSx}>
        {renderDifficultyText()}
      </Typography>
    );

    let largeGradeContent: React.ReactNode = null;
    if (!gradeFormatLoaded && !showGradeWhileLoading) {
      largeGradeContent = (
        <Skeleton variant="rounded" width={nameFontSize * 2.2} height={nameFontSize} sx={{ flexShrink: 0 }} />
      );
    } else if (formattedGrade && gradeDisplay === 'chip') {
      largeGradeContent = <GradeChip label={formattedGrade} />;
    } else if (formattedGrade) {
      largeGradeContent = (
        <Typography variant="body2" component="span" sx={largeGradeSx}>
          {formattedGrade}
        </Typography>
      );
    }
    const largeGradeElement = displayDifficulty && largeGradeContent;

    const resolveSetterText = () => {
      if (climb.is_draft) {
        return t('card.title.draftBy', {
          setter: climb.setter_username,
        });
      }
      if (climb.ascensionist_count) {
        return t('card.title.setByWithSends', {
          setter: climb.setter_username,
          sends: formatSends(climb.ascensionist_count, t),
        });
      }
      return t('card.title.setBy', {
        setter: climb.setter_username,
      });
    };
    const setterText = resolveSetterText();

    const setterElement = showSetterInfo && climb.setter_username && (
      <Typography variant="body2" component="span" color="text.secondary" sx={setterSx}>
        {setterText}
      </Typography>
    );

    if (gradePosition === 'right') {
      const subtitleParts: string[] = [];
      if (climb.is_draft) {
        subtitleParts.push(t('createClimbForm.draftBadge'));
      }
      if (!climb.is_draft && climb.ascensionist_count) {
        subtitleParts.push(formatSends(climb.ascensionist_count, t));
      }
      if (hasGrade) {
        subtitleParts.push(`${formatQuality(climb.quality_average!)}\u2605`);
      }
      if (showAngle && climb.angle !== undefined) {
        subtitleParts.push(`${climb.angle}\u00b0`);
      }
      if (showSetterInfo && climb.setter_username) {
        subtitleParts.push(climb.setter_username);
      }

      if (favorited) {
        subtitleParts.push('\u2665');
      }

      const subtitleContent =
        subtitleOverride ??
        (subtitleParts.length > 0 ? (
          subtitleParts.join(' \u00b7 ')
        ) : (
          <Box component="span" sx={italicSx}>
            {t('card.title.project')}
          </Box>
        ));

      return (
        <Box sx={rightContainerSx} className={className}>
          {/* Left: Name + subtitle */}
          <Box sx={rightLeftColumnSx}>
            {/* Row 1: Name with addon */}
            <Box sx={rowMinWidthSx}>
              {nameElement}
              {nameAddon}
            </Box>
            {/* Row 2: Stars + setter */}
            <Typography variant="body2" component="span" color="text.secondary" sx={resolvedSubtitleSx}>
              {subtitleContent}
            </Typography>
          </Box>
          {/* Right: rightAddon + colorized grade */}
          <Box sx={rightRightColumnSx}>
            {rightAddon}
            {largeGradeElement}
            {!formattedGrade && displayDifficulty && (
              <Typography variant="body2" component="span" color="text.secondary" sx={fallbackGradeSx}>
                {displayDifficulty}
              </Typography>
            )}
          </Box>
        </Box>
      );
    }

    if (layout === 'horizontal') {
      const secondLineContent = [];
      if (climb.is_draft) {
        secondLineContent.push(t('createClimbForm.draftBadge'));
      }
      if (hasGrade) {
        secondLineContent.push(`${displayDifficulty} ${formatQuality(climb.quality_average!)}★`);
      }
      if (showSetterInfo && climb.setter_username) {
        secondLineContent.push(`${climb.setter_username}`);
      }
      if (!climb.is_draft && climb.ascensionist_count) {
        secondLineContent.push(formatSends(climb.ascensionist_count, t));
      }

      return (
        <Box sx={centered ? horizontalCenteredSx : horizontalDefaultSx} className={className}>
          {/* Colorized grade - absolutely positioned left when centered */}
          {largeGradeElement && <Box sx={centered ? absoluteLeftSx : undefined}>{largeGradeElement}</Box>}
          {/* Center: Name and quality/setter stacked */}
          <Box sx={centered ? horizontalCenterColumnCenteredSx : horizontalCenterColumnDefaultSx}>
            {/* Row 1: Name with addon */}
            <Box sx={rowSx}>
              {nameElement}
              {nameAddon}
            </Box>
            {/* Row 2: Quality, setter, ascents */}
            <Typography variant="body2" component="span" color="text.secondary" sx={resolvedSubtitleSx}>
              {secondLineContent.length > 0 ? (
                secondLineContent.join(' · ')
              ) : (
                <Box component="span" sx={italicSx}>
                  {t('card.title.project')}
                </Box>
              )}
            </Typography>
          </Box>
          {/* Right addon - absolutely positioned right when centered */}
          {rightAddon && <Box sx={centered ? absoluteRightSx : undefined}>{rightAddon}</Box>}
        </Box>
      );
    }

    return (
      <Box sx={centered ? stackedCenteredSx : stackedDefaultSx} className={className}>
        {/* Row 1: Name with optional benchmark icon and addon (e.g., AscentStatus) */}
        <Box sx={rowSx}>
          {nameElement}
          {nameAddon}
        </Box>
        {/* Row 2: Difficulty/Quality and optional Angle */}
        {gradeElement}
        {/* Row 3 (optional): Setter info */}
        {setterElement}
      </Box>
    );
  },
  (prev, next) => {
    // Fast path: same climb reference
    if (prev.climb === next.climb) {
      return (
        prev.showAngle === next.showAngle &&
        prev.showSetterInfo === next.showSetterInfo &&
        prev.nameAddon === next.nameAddon &&
        prev.rightAddon === next.rightAddon &&
        prev.ellipsis === next.ellipsis &&
        prev.className === next.className &&
        prev.layout === next.layout &&
        prev.centered === next.centered &&
        prev.titleFontSize === next.titleFontSize &&
        prev.gradePosition === next.gradePosition &&
        prev.favorited === next.favorited &&
        prev.isNoMatch === next.isNoMatch &&
        prev.subtitleOverride === next.subtitleOverride &&
        prev.isActive === next.isActive &&
        prev.gradeDisplay === next.gradeDisplay
      );
    }

    // Different climb reference — compare display-relevant fields
    const prevClimb = prev.climb;
    const nextClimb = next.climb;

    if (prevClimb == null || nextClimb == null) {
      return prevClimb === nextClimb;
    }

    return (
      prevClimb.name === nextClimb.name &&
      prevClimb.difficulty === nextClimb.difficulty &&
      prevClimb.quality_average === nextClimb.quality_average &&
      prevClimb.benchmark_difficulty === nextClimb.benchmark_difficulty &&
      prevClimb.angle === nextClimb.angle &&
      prevClimb.setter_username === nextClimb.setter_username &&
      prevClimb.ascensionist_count === nextClimb.ascensionist_count &&
      prevClimb.is_draft === nextClimb.is_draft &&
      prevClimb.communityGrade === nextClimb.communityGrade &&
      prevClimb.is_no_match === nextClimb.is_no_match &&
      getMoonBoardMethod(prevClimb.characteristics) === getMoonBoardMethod(nextClimb.characteristics) &&
      // The other two characteristic-derived labels this row renders. Without
      // them a climb whose only change is its feet rule would keep the previous
      // climb's badge.
      isAnyFeet(prevClimb.characteristics) === isAnyFeet(nextClimb.characteristics) &&
      isCampus(prevClimb.characteristics) === isCampus(nextClimb.characteristics) &&
      prev.showAngle === next.showAngle &&
      prev.showSetterInfo === next.showSetterInfo &&
      prev.nameAddon === next.nameAddon &&
      prev.rightAddon === next.rightAddon &&
      prev.ellipsis === next.ellipsis &&
      prev.className === next.className &&
      prev.layout === next.layout &&
      prev.centered === next.centered &&
      prev.titleFontSize === next.titleFontSize &&
      prev.gradePosition === next.gradePosition &&
      prev.favorited === next.favorited &&
      prev.isNoMatch === next.isNoMatch &&
      prev.subtitleOverride === next.subtitleOverride &&
      prev.isActive === next.isActive &&
      prev.gradeDisplay === next.gradeDisplay
    );
  },
);

ClimbTitle.displayName = 'ClimbTitle';

export default ClimbTitle;
