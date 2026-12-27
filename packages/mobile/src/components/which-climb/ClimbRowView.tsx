import { toBoardName } from '@boardsesh/board-config';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';
import { borderRadius, spacing } from '../../theme/tokens';
import { ClimbHeadingView } from '../attempts/ClimbHeading';
import { ClimbAttributeIcons } from '../ClimbAttributeIcons';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { SpokenGlyph } from '../SpokenGlyph';
import { storyColors as colors } from '../story-player/story-palette';
import type { ClimbRowText } from './use-climb-row-text';

type ClimbRowViewProps = {
  item: ClimbItem;
  text: ClimbRowText;
  /** For its marks. Null while it isn't there. */
  climb: Climb | null;
  grade: { label: string; color: string } | null;
  picture: ReactNode;
  disabled: boolean;
  onPress: () => void;
};

function Marks({ climb, log }: { climb: Climb | null; log?: AscentFeedItem }) {
  const { t } = useTranslation('you');
  const boardName = log?.boardType ?? climb?.boardType;
  return (
    <>
      {climb ? (
        <ClimbAttributeIcons
          benchmarkDifficulty={climb.benchmark_difficulty}
          boardName={boardName ? (toBoardName(boardName) ?? undefined) : undefined}
          characteristics={climb.characteristics}
          isNoMatch={climb.is_no_match}
        />
      ) : null}
      {log?.hasBetaVideo ? (
        <SpokenGlyph label={t('mobile.logbook.row.a11yHasBetaVideo')}>
          <Icon name="video.fill" size={13} color={colors.accent} />
        </SpokenGlyph>
      ) : null}
    </>
  );
}

/** A climb the video can go on. What it is on now, and what is suggested, stand out from the rest. */
export function ClimbRowView({ item, text, climb, grade, picture, disabled, onPress }: ClimbRowViewProps) {
  const kind = item.kind === 'offer' ? item.choice.kind : null;
  const isCurrent = kind === 'current';
  return (
    <PressableSurface
      disabled={disabled}
      style={[styles.row, (isCurrent || kind === 'suggested') && styles.featured]}
      feedback="opacity"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: isCurrent, disabled }}
      testID="climb-choice"
    >
      <ClimbHeadingView
        {...text}
        grade={grade}
        picture={picture}
        marks={<Marks climb={climb} log={item.kind === 'climb' ? undefined : item.log} />}
      />
      {isCurrent ? <Icon name="check.small" size={20} color={colors.accent} /> : null}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 72,
  },
  featured: {
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
    marginHorizontal: spacing[4],
    marginVertical: spacing[1],
    padding: spacing[3],
  },
});
