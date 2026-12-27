import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import type { CloudVideo } from '../../lib/attempts/cloud-video';
import type { AttemptQuery } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { CardActionRow, type CardAction } from '../CardActionRow';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { isLargeText } from './review-metrics';
import { noIds, useCloudLine, useLineWords, useSameIds, type CloudLineStage } from './use-cloud-line';

type LibraryProps = {
  archive: Archive;
  /** Everything the list is about, also what it has not read yet. */
  query: AttemptQuery;
  loaded: readonly CloudVideo[];
};

/** What each list of the library was about last time, so that the line is there from the start when they come back. */
const lastRead = new WeakMap<Archive, Map<string, readonly string[]>>();
function remember(archive: Archive, scope: string, ids: readonly string[]) {
  const lists = lastRead.get(archive) ?? new Map<string, readonly string[]>();
  lastRead.set(archive, lists.set(scope, ids));
}

/** Over the library, which reads its videos a page at a time. The line is about all of them. */
export function LibraryCloudLine({ archive, query, loaded }: LibraryProps) {
  const scope = JSON.stringify(query);
  const revision = useArchiveRevision();
  const [read, setRead] = useState<{ scope: string; ids: readonly string[] }>();
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return undefined;
    }
    let isHere = true;
    archive.linkedIds(query).then(
      (ids) => {
        if (isHere && archive.current()) {
          remember(archive, scope, ids);
          setRead({ scope, ids });
        }
      },
      // The list itself says that the library can't be read.
      () => {},
    );
    return () => {
      isHere = false;
    };
  }, [archive, query, scope, revision]);
  // Other videos now. What was looked for is not what they see any more. Closing the screen stops nothing.
  const last = useRef(scope);
  useEffect(() => {
    if (last.current !== scope) {
      cloudDownloads(archive).stopGathering(last.current);
      last.current = scope;
    }
  }, [archive, scope]);

  const ids = useSameIds((read?.scope === scope ? read.ids : lastRead.get(archive)?.get(scope)) ?? noIds);
  const every = useMemo(() => new Set(ids), [ids]);
  const loadedIds = useSameIds(loaded.filter(({ id }) => every.has(id)).map(({ id }) => id));
  return <LineOf key={scope} archive={archive} scope={scope} ids={ids} loaded={loadedIds} />;
}

type LineProps = { archive: Archive; scope: string; ids: readonly string[]; loaded: readonly string[] };

function LineOf({ archive, scope, ids, loaded }: LineProps) {
  const { stage, onGet, onCancel } = useCloudLine(archive, scope, ids, loaded);
  return stage ? <CloudLineView stage={stage} onGet={onGet} onCancel={onCancel} /> : null;
}

type ViewProps = { stage: CloudLineStage; onGet: () => void; onCancel: () => void };

/** The line itself, for a story too. */
export function CloudLineView({ stage, onGet, onCancel }: ViewProps) {
  const { t: common } = useTranslation('common');
  const { systemColors } = useTheme();
  const { words, get, canCancel } = useLineWords(stage);
  // Beside large words an action leaves them a column a few letters wide, so it goes under them.
  const isLarge = isLargeText(useWindowDimensions().fontScale);
  const fetching: CardAction | null = get
    ? { title: get, onPress: onGet, variant: 'text', testID: 'cloud-line-get' }
    : null;
  const stopping: CardAction | null = canCancel
    ? { title: common('actions.cancel'), onPress: onCancel, variant: 'text', testID: 'cloud-line-cancel' }
    : null;
  const first = fetching ?? stopping;
  return (
    <View style={styles.gutter}>
      <View
        style={[styles.line, isLarge && styles.stacked, { backgroundColor: systemColors.secondaryGroupedBackground }]}
        testID="cloud-line"
      >
        <Text variant="subheadline" numeric color={systemColors.label} style={isLarge ? undefined : styles.words}>
          {words}
        </Text>
        {isLarge && first ? (
          <CardActionRow primary={first} secondary={(fetching && stopping) ?? undefined} />
        ) : (
          <View style={styles.actions}>
            {get ? <TextAction label={get} onPress={onGet} testID="cloud-line-get" /> : null}
            {canCancel ? (
              <TextAction label={common('actions.cancel')} onPress={onCancel} testID="cloud-line-cancel" />
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: spacing[4] },
  line: {
    ...cardCorners,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[4],
  },
  // The actions keep their side: `marginStart: 'auto'` puts them on the trailing one.
  stacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  /** On the trailing side, also under the words. The gaps keep the tap targets apart. */
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    maxWidth: '100%',
    marginStart: 'auto',
    columnGap: spacing[5],
    rowGap: spacing[6],
  },
});
