import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { ART_SLOTS } from '../art-slot';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import type { NewBenchmarkRow } from './new-benchmarks-shelf';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;
const MARKED_DATE_OPTIONS: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

/**
 * What tapping a new benchmark does, on the Home shelf and on its See all list
 * alike: the climb opens in the play drawer at the angle it became a benchmark,
 * on the board's own size and sets. `source` only decides whether the tap counts
 * as a Home section tap.
 */
export function useOpenNewBenchmark(source: 'home' | 'list'): (row: NewBenchmarkRow) => void {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  return useCallback(
    (row: NewBenchmarkRow) => {
      hapticLight();
      if (source === 'home') {
        track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'climb' });
      }
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: row.entry.climb.uuid,
          boardType: row.board.boardType,
          layoutId: row.board.layoutId,
          angle: row.entry.angle,
          sizeId: row.board.sizeId,
          setIds: row.board.setIds.join(','),
        },
        { openPlayDrawer, router },
      );
    },
    [source, openPlayDrawer, router],
  );
}

/** What a new benchmark says, as Home's card and as the See all list's row. Its grade leads: a long line cuts the setter. */
export function useNewBenchmarkWords() {
  const { t, i18n } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const locale = i18n.language;
  return useCallback(
    ({ entry, board, benchmarkTerm }: NewBenchmarkRow) => {
      const { climb } = entry;
      const date = getCachedDateTimeFormat(locale, MARKED_DATE_OPTIONS).format(new Date(entry.markedAt));
      const eyebrow =
        benchmarkTerm === 'verified'
          ? t('mobile.home.sections.newBenchmarks.eyebrowVerified', { date })
          : t('mobile.home.sections.newBenchmarks.eyebrowBenchmark', { date });
      const grade = formatGrade(climb.difficulty, board.boardType) || null;
      const angle = `${entry.angle}°`;
      const subtitle = [grade, angle, climb.setter_username].filter(Boolean).join(' · ');
      return { eyebrow, grade, angle, subtitle, spoken: `${climb.name}, ${eyebrow}, ${subtitle}` };
    },
    [t, locale, formatGrade],
  );
}

/**
 * One new benchmark as a large-art `ArtRow`: the eyebrow names the list and the
 * day it was marked, the subtitle leads with the grade so a long line cuts the
 * setter, never the grade. For the See all list; Home draws cards.
 */
export const NewBenchmarkClimbRow = memo(function NewBenchmarkClimbRow({
  row,
  onOpen,
  testID,
}: {
  row: NewBenchmarkRow;
  onOpen: (row: NewBenchmarkRow) => void;
  testID: string;
}) {
  const { systemColors } = useTheme();
  const { entry, board } = row;
  const { climb } = entry;
  const boardName = toBoardName(board.boardType);
  const handlePress = useCallback(() => onOpen(row), [onOpen, row]);
  const placeholderStyle = useMemo(
    () => [styles.placeholder, { backgroundColor: systemColors.tertiaryFill }],
    [systemColors.tertiaryFill],
  );
  const setIds = useMemo(() => board.setIds.join(','), [board.setIds]);
  const thumbnail = useMemo(
    () =>
      climb.frames && boardName ? (
        <ClimbListThumbnail
          climbUuid={climb.uuid}
          frames={climb.frames}
          boardName={boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={setIds}
          size={THUMBNAIL_SIZE}
        />
      ) : (
        <View style={placeholderStyle} />
      ),
    [climb.frames, climb.uuid, boardName, board.layoutId, board.sizeId, setIds, placeholderStyle],
  );

  const { eyebrow, subtitle, spoken } = useNewBenchmarkWords()(row);
  return (
    <ArtRow
      art={thumbnail}
      artSize="large"
      eyebrow={eyebrow}
      title={climb.name}
      subtitle={subtitle}
      accessory="chevron"
      onPress={handlePress}
      accessibilityLabel={spoken}
      testID={testID}
    />
  );
});

const styles = StyleSheet.create({
  placeholder: {
    width: ART_SLOTS.large.width,
    height: ART_SLOTS.large.height,
    borderRadius: borderRadius.sm,
  },
});
