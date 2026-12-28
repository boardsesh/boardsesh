import { useCallback, useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, type ListRenderItemInfo } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { comingIn, needsImportRow, reviewStatus } from '../../lib/attempts/arrival';
import type { ImportJob } from '../../lib/attempts/import-job-state';
import { tappedOutcome, type ReadClip, type ReviewGroup } from '../../lib/attempts/review-groups';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { spacing } from '../../theme/tokens';
import type { ClimbHeadingProps } from './ClimbHeading';
import { DayHeading } from './DayHeading';
import { FindVideos } from './FindVideos';
import { ReviewCheck } from './ReviewCheck';
import type { BatchTurns } from './use-batch-turns';
import { ReviewGroupHeader } from './ReviewGroupHeader';
import { ReviewRow } from './ReviewRow';
import { SkeletonPiles, WaitingHeader, WaitingRow } from './ReviewSkeleton';
import { ReviewStatusLine } from './ReviewStatusLine';
import { useReviewText } from './review-text';

type Props = {
  archive: Archive;
  groups: readonly ReviewGroup[];
  /** The logbook is still being read, so nothing here says yet what it is. */
  isReading: boolean;
  /** More can still be coming in. The row over the list says so, and then the list has no line of its own. */
  job?: ImportJob | null;
  busy: boolean;
  onOpen: (id: string) => void;
  endings?: EndingScan;
  batchTurns?: BatchTurns;
  onWatchEnding?: (id: string) => void;
  onFlip: (reading: ReadClip, outcome: Attempt['outcome']) => void;
  onChange: (ids: readonly string[]) => void;
  Heading?: ComponentType<ClimbHeadingProps>;
  /** For a story: they said **Not now** about the videos in iCloud. */
  isCloudPutAway?: boolean;
};
type Item =
  | { type: 'day'; key: string; day: string }
  | { type: 'group'; key: string; group: ReviewGroup }
  | { type: 'video'; key: string; reading: ReadClip; next: Attempt['outcome']; isLast: boolean };
const keyOf = ({ key }: Item) => key;

type StatusProps = { groups: readonly ReviewGroup[]; isReading: boolean; isScanning: boolean };

/** Where the review stands, and why Save is off when it is. */
function ListStatus({ groups, isReading, isScanning }: StatusProps) {
  const { t } = useTranslation('video');
  const status = useMemo(
    () => reviewStatus({ readings: groups.flatMap(({ clips }) => clips), isReading }),
    [groups, isReading],
  );
  const later = isScanning ? t('bulk.scanningSave') : null;
  switch (status.kind) {
    case 'reading':
      return <ReviewStatusLine title={t('bulk.matching')} detail={t('bulk.private')} isPrivate />;
    case 'nothing':
      return <ReviewStatusLine title={t('bulk.nothingReady')} detail={t('bulk.saveNoneHint')} />;
    case 'some':
      return (
        <ReviewStatusLine
          title={t('bulk.ready', { number: status.ready, total: status.total })}
          detail={later ?? t('bulk.readyRest', { count: status.rest })}
        />
      );
    case 'all':
      return (
        <ReviewStatusLine
          title={t('bulk.ready', { number: status.total, total: status.total })}
          detail={later ?? t('bulk.private')}
          isPrivate={!later}
        />
      );
    case 'gone':
      return (
        <ReviewStatusLine title={t('bulk.videos', { count: status.total })} detail={t('bulk.private')} isPrivate />
      );
  }
}

/** Every video on one screen, piled per climb, so a whole session can be checked at a glance. */
export function ReviewList({
  archive,
  groups,
  isReading,
  job = null,
  busy,
  onOpen,
  onFlip,
  onChange,
  Heading,
  endings,
  batchTurns,
  onWatchEnding,
  isCloudPutAway,
}: Props) {
  const { t } = useTranslation('video');
  const { day, isToday } = useReviewText();
  const { bottom } = useSafeAreaInsets();
  const inset = useMemo(() => ({ paddingHorizontal: spacing[4], paddingBottom: bottom + spacing[4] }), [bottom]);
  const { items, videos, isLost, isOpen } = useMemo(() => {
    const rows: Item[] = [];
    // Also over today's session: nobody knows the day before the videos are here, and its line keeps its place.
    let shown: string | null | undefined;
    for (const group of groups) {
      if (group.day !== shown) {
        const at = group.clips[0].clip.filmedMs;
        rows.push({
          type: 'day',
          key: 'day ' + group.key,
          day: at !== null && isToday(at) ? t('bulk.today') : day(at),
        });
        shown = group.day;
      }
      rows.push({ type: 'group', key: 'group ' + group.key, group });
      group.clips.forEach((reading, index) =>
        rows.push({
          type: 'video',
          key: reading.clip.id,
          reading,
          next: tappedOutcome(reading, group),
          isLast: index === group.clips.length - 1,
        }),
      );
    }
    const readings = groups.flatMap(({ clips }) => clips);
    return {
      items: rows,
      videos: readings.map(({ clip }) => clip),
      isOpen: readings.some(({ clip, outcome }) => !clip.missing && outcome === null),
      isLost: readings.some(({ clip }) => clip.link === 'unmatched'),
    };
  }, [day, groups, isToday, t]);
  const render = useCallback(
    ({ item }: ListRenderItemInfo<Item>) => {
      if (item.type === 'day') {
        return <DayHeading day={item.day} />;
      }
      if (isReading) {
        return item.type === 'group' ? (
          <WaitingHeader />
        ) : (
          <WaitingRow isLast={item.isLast} video={{ archive, clip: item.reading.clip }} />
        );
      }
      if (item.type === 'group') {
        return <ReviewGroupHeader group={item.group} disabled={busy} onChange={onChange} Heading={Heading} />;
      }
      const ending = endings?.hints.get(item.key);
      const trim = endings?.trims?.selected.get(item.key);
      return (
        <ReviewRow
          archive={archive}
          reading={item.reading}
          next={item.next}
          trim={trim}
          trimAvailable={endings?.trims?.offered.has(item.key)}
          scanIssue={endings?.skipReasons.get(item.key)}
          isLast={item.isLast}
          disabled={busy}
          onOpen={ending && onWatchEnding ? onWatchEnding : onOpen}
          onFlip={onFlip}
        />
      );
    },
    [
      Heading,
      archive,
      busy,
      endings?.hints,
      endings?.trims,
      endings?.skipReasons,
      onChange,
      isReading,
      onFlip,
      onOpen,
      onWatchEnding,
    ],
  );
  const coming = comingIn(job);
  return (
    <FlatList
      data={items}
      renderItem={render}
      keyExtractor={keyOf}
      contentContainerStyle={inset}
      initialNumToRender={14}
      maxToRenderPerBatch={8}
      windowSize={5}
      ListHeaderComponent={
        <>
          {job && needsImportRow(job) ? null : (
            <ListStatus groups={groups} isReading={isReading} isScanning={!!endings?.running} />
          )}
          {isLost ? <FindVideos archive={archive} /> : null}
          <ReviewCheck
            isCloudPutAway={isCloudPutAway}
            archive={archive}
            videos={videos}
            endings={endings}
            batchTurns={batchTurns}
            onWatchEnding={onWatchEnding}
            isReading={isReading}
            hasOpen={isOpen}
          />
        </>
      }
      ListFooterComponent={coming ? <SkeletonPiles count={coming} /> : undefined}
      testID="review-list"
    />
  );
}
