import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { posterOf } from '../../lib/climb-videos/poster';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS } from '../art-slot';
import { Button } from '../Button';
import { Card } from '../Card';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { VideoCardFace } from '../climb-videos/VideoCardFace';
import { Icon } from '../Icon';
import { InsetGroupedList } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { ProfileGradePill } from '../profile/ProfileGradePill';
import { Text } from '../Text';
import { openVideo } from '../video-player/open-video';
import { HomeSectionFrame } from './HomeSectionFrame';
import type { ProjectBeta } from './project-beta';
import { useBetaWatched, useProjectBeta } from './use-project-beta';

const PROJECTS_SHOWN = 3;
const FEATURED_WIDTH = 170;
const PLAY_SIZE = 48;
const DOT_SIZE = 8;
/** From here the words don't fit beside the still. */
const STACKED_FONT_SCALE = 1.35;
/** The names are under the card or beside it. */
const NAMED = { page: 'climber', isNamedBelow: true } as const;

/** The player goes first, and there is no other one under it to close. */
const leaveClimb = (push: () => void) => push();

/**
 * "New beta for your projects" (#8250): videos by others of climbs they tried and have not sent, that they have
 * not watched. The project with the newest video is a card, up to two more are rows. A tap plays them, and the
 * name on the card opens the climb. Draws nothing when nothing is new, and without a signal.
 */
export const HomeProjectBetaSection = memo(function HomeProjectBetaSection() {
  const beta = useProjectBeta();
  const remember = useBetaWatched();
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();

  const watch = useCallback(
    (opened: ProjectBeta) => {
      const { videos } = opened;
      const [video] = videos;
      // The climb of the video: a merged one has another uuid than the project.
      const { boardName, uuid, name } = video.climb;
      remember(opened);
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'projectBeta', target: 'watch' });
      const from = { kind: 'climb', boardName, uuid, name } as const;
      openVideo({ video, list: { videos, from }, leaveClimb, source: 'home_project_beta' });
    },
    [remember],
  );
  const openClimb = useCallback(
    ({ project, videos: [{ climb }] }: ProjectBeta) => {
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'projectBeta', target: 'climb' });
      const { boardName: boardType, uuid: climbUuid, layoutId } = climb;
      openClimbInPlayDrawer(
        { kind: 'ref', climbUuid, boardType, layoutId, angle: project.latest.angle },
        { openPlayDrawer, router },
      );
    },
    [openPlayDrawer, router],
  );
  return <HomeProjectBetaSectionView beta={beta} onWatch={watch} onOpenClimb={openClimb} />;
});

type Handlers = {
  onWatch: (beta: ProjectBeta) => void;
  onOpenClimb: (beta: ProjectBeta) => void;
};

/** Its drawing, for Home and for stories. */
export const HomeProjectBetaSectionView = memo(function HomeProjectBetaSectionView({
  beta,
  onWatch,
  onOpenClimb,
}: Handlers & { beta: readonly ProjectBeta[] }) {
  const { t } = useTranslation('feed');
  const [featured, ...others] = beta.slice(0, PROJECTS_SHOWN);
  if (!featured) {
    return null;
  }
  return (
    <HomeSectionFrame title={t('mobile.home.sections.projectBeta.title')} testID="home-section-project-beta">
      <View style={styles.cards}>
        <FeaturedProject beta={featured} onWatch={onWatch} onOpenClimb={onOpenClimb} />
        {others.length > 0 ? (
          <InsetGroupedList>
            {others.map((other) => (
              <ProjectRow key={other.project.latest.climbUuid} beta={other} onWatch={onWatch} />
            ))}
          </InsetGroupedList>
        ) : null}
      </View>
    </HomeSectionFrame>
  );
});

function useProjectWords({ project, videos: [{ climb }], newCount }: ProjectBeta) {
  const { t } = useTranslation('feed');
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const { latest } = project;
  return {
    name: climb.name ?? latest.climbName ?? t('mobile.home.sections.projects.unknownClimb'),
    grade:
      formatGradeByDifficultyId(latest.difficulty, latest.boardType) ?? formatGrade(climb.difficulty, climb.boardName),
    newVideos: t('mobile.home.sections.projectBeta.newVideos', { count: newCount }),
  };
}

const FeaturedProject = memo(function FeaturedProject({
  beta,
  onWatch,
  onOpenClimb,
}: Handlers & { beta: ProjectBeta }) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { project, videos, newCount } = beta;
  const [video] = videos;
  const { name, grade, newVideos } = useProjectWords(beta);
  const watch = useCallback(() => onWatch(beta), [onWatch, beta]);
  const openClimb = useCallback(() => onOpenClimb(beta), [onOpenClimb, beta]);
  const tries = t('mobile.home.sections.projectBeta.triesOver', {
    tries: t('mobile.home.sections.projects.tries', { count: project.tries }),
    sessions: t('mobile.home.sections.week.sessions', { count: project.sessions }),
  });
  const climbers = climberNames(videos.slice(0, newCount));
  return (
    <Card>
      <View style={fontScale >= STACKED_FONT_SCALE ? styles.stacked : styles.featured}>
        <View style={styles.still}>
          <HostedVideoCard video={video} width={FEATURED_WIDTH} on={NAMED} onOpen={watch} />
          <View style={styles.playArea} pointerEvents="none">
            <View style={styles.play}>
              <Icon name="play.fill" size={22} color={iosSystemColors.white} />
            </View>
          </View>
        </View>
        <View style={styles.words}>
          <PressableSurface
            onPress={openClimb}
            // The server leaves the layout out for a climb they can't open.
            disabled={video.climb.layoutId === null}
            feedback="opacity"
            accessibilityRole="button"
            accessibilityLabel={t('mobile.home.sections.beta.openClimb', { climb: name })}
            hitSlop={12}
            testID="home-project-beta-climb"
          >
            <Text variant="title3" emphasized color={systemColors.label} numberOfLines={3}>
              {name}
            </Text>
          </PressableSurface>
          <View style={styles.line}>
            {grade ? <ProfileGradePill grade={grade} /> : null}
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {tVideo('compare.angle', { angle: project.latest.angle })}
            </Text>
          </View>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {tries}
          </Text>
          <View style={styles.line}>
            <View style={[styles.dot, { backgroundColor: brandColors.success }]} />
            <Text variant="subheadline" emphasized color={systemColors.label} style={styles.newVideos}>
              {newVideos}
            </Text>
          </View>
          {climbers ? (
            <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={3}>
              {climbers}
            </Text>
          ) : null}
          <View style={styles.watch}>
            <Button
              title={t('mobile.home.sections.projectBeta.watch')}
              accessibilityLabel={t('mobile.home.sections.projectBeta.watchClimb', { climb: name })}
              variant="tonal"
              minHeight={44}
              icon="play.fill"
              onPress={watch}
              ignoreContainerSafeArea
              style={styles.watchButton}
            />
          </View>
        </View>
      </View>
    </Card>
  );
});

/** Whoever has no name is only in the number. */
const climberNames = (videos: readonly ShownVideo[]): string =>
  [...new Set(videos.map(({ climber }) => climber?.displayName?.trim()))].filter(Boolean).join(', ');

const ProjectRow = memo(function ProjectRow({ beta, onWatch }: Pick<Handlers, 'onWatch'> & { beta: ProjectBeta }) {
  const { t } = useTranslation('feed');
  const { name, grade, newVideos } = useProjectWords(beta);
  const { id, posterUrl } = beta.videos[0];
  const watch = useCallback(() => {
    hapticLight();
    onWatch(beta);
  }, [onWatch, beta]);
  const still = useMemo(
    () => (
      // The row is the button.
      <View pointerEvents="none">
        <VideoCardFace
          size="compact"
          width={ART_SLOTS.regular.width}
          picture={
            posterUrl ? { pictureKey: posterUrl, ...posterOf(id, posterUrl), recyclingKey: id, isMasked: true } : null
          }
        />
      </View>
    ),
    [id, posterUrl],
  );
  const pill = useMemo(() => (grade ? <ProfileGradePill grade={grade} /> : undefined), [grade]);
  return (
    <ArtRow
      art={still}
      artSize="regular"
      title={name}
      status={pill}
      keepsStatusOnLine
      titleLines={2}
      subtitle={newVideos}
      accessory="chevron"
      onPress={watch}
      accessibilityLabel={[t('mobile.home.sections.projectBeta.watchClimb', { climb: name }), grade, newVideos]
        .filter(Boolean)
        .join(', ')}
      testID={`home-project-beta-${beta.project.latest.climbUuid}`}
    />
  );
});

const styles = StyleSheet.create({
  cards: { gap: spacing[3] },
  featured: { flexDirection: 'row', gap: spacing[3] },
  stacked: { gap: spacing[3] },
  still: { width: FEATURED_WIDTH },
  playArea: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  play: {
    width: PLAY_SIZE,
    height: PLAY_SIZE,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  words: { flex: 1, minWidth: 0, gap: spacing[2] },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: borderRadius.full },
  newVideos: { flexShrink: 1 },
  watch: { marginTop: 'auto' },
  watchButton: { width: '100%' },
});
