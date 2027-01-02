import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { GymArrivalEvidence } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { CardActionRow } from '../CardActionRow';
import { ChromeIconButton } from '../ChromeIconButton';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import type { SwitcherBoard } from '../home/board-switcher/home-switcher-boards';
import { SwitcherBoardDetail } from '../home/board-switcher/SwitcherBoardDetail';
import { switcherBoardLabel } from '../home/board-switcher/switcher-board-label';
import { SwitcherBoardRow } from '../home/board-switcher/SwitcherBoardRow';
import { SwitcherCovers } from '../home/board-switcher/SwitcherCovers';
import { Icon } from '../Icon';
import { Text } from '../Text';

const ART_SIZE = 64;
const GLYPH_SIZE = 16;
/** From here the words need the card's whole width, so Switch goes under them. */
const STACKED_FONT_SCALE = 1.3;
const STACKED_WIDTH = 350;

export type GymArrivalCardViewProps = {
  /** Null for a wall at no gym. Then the board's own name says where they are. */
  gymName: string | null;
  /** One, or the boards it can be. Never none. */
  boards: SwitcherBoard[];
  evidence: GymArrivalEvidence;
  onSwitch: (board: UserBoard) => void;
  onDismiss: () => void;
  /** For captures: the picture of the one board has drawn (or failed). */
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
  /** The text size the layout follows. The system's, unless a story says otherwise. */
  fontScale?: number;
};

/** "You're at Climbat La Foixarda": Switch for one board, or the boards themselves when it can be several. */
export const GymArrivalCardView = memo(function GymArrivalCardView({
  gymName,
  boards,
  evidence,
  onSwitch,
  onDismiss,
  onArtReadinessChange,
  fontScale,
}: GymArrivalCardViewProps) {
  const { t } = useTranslation('boards');
  const window = useWindowDimensions();
  const isStacked = (fontScale ?? window.fontScale) > STACKED_FONT_SCALE || window.width < STACKED_WIDTH;
  const [first] = boards;
  const onlyBoard = boards.length === 1 ? first : undefined;
  const takeOnly = useCallback(() => {
    if (onlyBoard) {
      onSwitch(onlyBoard.board);
    }
  }, [onSwitch, onlyBoard]);
  // At a gym the board is the small line. At none its name is the heading already.
  const detail = useMemo(
    () => (onlyBoard ? { ...onlyBoard, place: gymName === null ? null : onlyBoard.name } : null),
    [onlyBoard, gymName],
  );
  if (!first) {
    return null;
  }

  const heading = gymName ?? first.name;
  const spoken = [
    t('mobile.gymArrival.youAreAtPlace', { place: heading }),
    detail
      ? switcherBoardLabel({ ...detail, name: detail.place ?? '', place: null })
      : t('mobile.gymArrival.whichBoard'),
  ]
    .filter(Boolean)
    .join('. ');
  const switchButton = {
    title: t('mobile.gymArrival.switch'),
    accessibilityLabel: t('mobile.gymArrival.switchTo', { board: first.name }),
    onPress: takeOnly,
    variant: 'filled',
    size: 'small',
    minHeight: 44,
    // It can mount while the Climbs list's header is out of sight.
    ignoreContainerSafeArea: true,
    testID: 'gym-arrival-switch',
  } as const;

  return (
    <View testID="gym-arrival-card">
      <Card>
        <View style={styles.row}>
          {onlyBoard ? (
            <BoardThumbnail
              board={onlyBoard.board}
              size={ART_SIZE}
              shape="cover"
              onArtReadinessChange={onArtReadinessChange}
            />
          ) : null}
          <Words heading={heading} spoken={spoken} evidence={evidence} detail={detail} />
          {onlyBoard && !isStacked ? <Button {...switchButton} /> : null}
          <ChromeIconButton
            icon="close"
            appearance="bare"
            onPress={onDismiss}
            accessibilityLabel={t('mobile.gymArrival.dismiss')}
            testID="gym-arrival-dismiss"
          />
        </View>
        {onlyBoard && isStacked ? <CardActionRow primary={switchButton} style={styles.action} /> : null}
        {onlyBoard ? null : (
          <View style={styles.choices}>
            {isStacked ? (
              boards.map((board) => (
                <SwitcherBoardRow key={board.board.uuid} board={board} isStacked onSelect={onSwitch} />
              ))
            ) : (
              <SwitcherCovers boards={boards} isLoading={false} onSelect={onSwitch} />
            )}
          </View>
        )}
      </Card>
    </View>
  );
});

function Words({
  heading,
  spoken,
  evidence,
  detail,
}: {
  heading: string;
  spoken: string;
  evidence: GymArrivalEvidence;
  detail: SwitcherBoard | null;
}) {
  const { t } = useTranslation('boards');
  const { systemColors, brandColors } = useTheme();
  const isPlaced = evidence === 'gps' || evidence === 'wifi';
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={spoken} style={styles.words}>
      <View style={styles.kicker}>
        <Icon
          name={isPlaced ? 'location.fill' : 'bluetooth'}
          size={GLYPH_SIZE}
          color={brandColors.primaryStrong}
          maxFontSizeMultiplier={1}
        />
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.kickerText}>
          {t('mobile.gymArrival.youAreAt')}
        </Text>
      </View>
      <Text variant="headline" emphasized numberOfLines={3}>
        {heading}
      </Text>
      {detail ? <SwitcherBoardDetail board={detail} variant="subheadline" hasCheck={false} placeLines={2} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  kicker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  kickerText: {
    flexShrink: 1,
  },
  action: {
    marginTop: spacing[3],
  },
  // The covers and rows bring their own gutter, as wide as the card's padding.
  choices: {
    marginTop: spacing[2],
    marginHorizontal: -spacing[4],
  },
});
