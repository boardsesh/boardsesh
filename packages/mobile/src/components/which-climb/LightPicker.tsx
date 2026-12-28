import { MOONBOARD_LAYOUTS } from '@boardsesh/board-config';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { holdName } from '@boardsesh/active-holds';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { subscribeToSprayWallWithdrawals } from '../../lib/spray/spray-wall-registry';
import { useSetting } from '../../settings/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { lightGuide } from '../../lib/which-climb/light-guide';
import {
  listLitHoldTargets,
  mirrorLitHolds,
  searchLitHolds,
  type LitHoldTarget,
  type LitHoldMatch,
} from '../../lib/which-climb/lit-holds';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { ReadableColumn } from '../ReadableColumn';
import { SegmentedControl } from '../SegmentedControl';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { LightGrid } from './LightGrid';
import { useLightFrame, type LightSource } from './use-light-frame';

type RenderClimb = (item: ClimbItem) => ReactElement;
type Props = { source: LightSource; renderClimb: RenderClimb; disabled: boolean };

const fractions = { start: 0.04, middle: 0.5, end: 0.96 } as const;

type ResultsProps = { target: LitHoldTarget; ids: number[]; renderClimb: RenderClimb };
function Results({ target, ids, renderClimb }: ResultsProps) {
  const { t } = useTranslation('video');
  const [mirror, setMirror] = useState(false);
  const canMirror = useMemo(() => mirrorLitHolds(target, []) !== null, [target]);
  const queryIds = useMemo(() => (mirror ? mirrorLitHolds(target, ids) : ids), [target, mirror, ids]);
  return (
    <>
      {canMirror && (
        <Button
          title={mirror ? t('lights.original') : t('lights.mirror')}
          variant="tonal"
          size="small"
          onPress={() => setMirror(!mirror)}
        />
      )}
      {queryIds ? (
        <>
          {mirror && <Text color={colors.secondaryLabel}>{t('lights.mirrorHint')}</Text>}
          <Matches
            key={String(mirror) + queryIds.join(',')}
            target={target}
            ids={queryIds}
            mirror={mirror}
            renderClimb={renderClimb}
          />
        </>
      ) : (
        <Text color={colors.secondaryLabel}>{t('lights.mirrorMissing')}</Text>
      )}
    </>
  );
}

function Matches({ target, ids, renderClimb, mirror }: ResultsProps & { mirror: boolean }) {
  const { t } = useTranslation('video');
  const [matches, setMatches] = useState<LitHoldMatch[] | null>();
  useEffect(() => {
    // A couple of quick corrections should cost one catalogue read.
    let current = true;
    const timer = setTimeout(() => {
      void searchLitHolds(target, ids).then(
        (found) => {
          if (current) {
            setMatches(found);
          }
        },
        () => {
          if (current) {
            setMatches(null);
          }
        },
      );
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [target, ids]);
  if (matches === undefined) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!matches?.length) {
    return <Text color={colors.secondaryLabel}>{matches ? t('lights.noMatch') : t('lights.failed')}</Text>;
  }
  return (
    <>
      {matches.map((match) => (
        <View key={match.key}>
          <Text variant="footnote" emphasized color={match.exact ? colors.accent : colors.secondaryLabel}>
            {match.exact
              ? t('lights.exact')
              : t('lights.extras', {
                  holds: (mirror ? (mirrorLitHolds(target, match.missingIds) ?? match.missingIds) : match.missingIds)
                    .map((id) => (target.rows ? holdName(id) : '#' + id))
                    .join(', '),
                })}
          </Text>
          {renderClimb({ ...match, isMirror: mirror })}
        </View>
      ))}
    </>
  );
}

function FrameSearch({ source, targets, renderClimb, disabled }: Props & { targets: LitHoldTarget[] }) {
  const { t } = useTranslation('video');
  const [choice, setChoice] = useState(targets[0].board.key);
  const target = targets.find((candidate) => candidate.board.key === choice) ?? targets[0];
  const [moment, setMoment] = useState<keyof typeof fractions>('start');
  const frame = useLightFrame(source, fractions[moment]);
  const config = target.board.config;
  const grid = useMemo(
    () =>
      target.rows === null
        ? { geometry: target.geometry, guide: lightGuide(config, target.geometry) }
        : {
            rows: target.rows,
            firstRow: config.layoutId === MOONBOARD_LAYOUTS['mini-moonboard-2020'].id ? 2 : 1,
            allowedIds: target.allowedIds,
          },
    [target, config],
  );
  const version = target.rows === null ? target.wall?.version : undefined;
  const gridKey = [target.board.key, config.setIds, moment, target.generation, version].join(':');
  return (
    <>
      <Text variant="subheadline" color={colors.secondaryLabel}>
        {t('lights.hint')}
      </Text>
      {targets.length > 1 ? (
        <>
          <Text variant="headline">{t('lights.layout')}</Text>
          <View style={styles.choices}>
            {targets.map(({ board, label }) => (
              <Button
                key={board.key}
                title={label}
                variant={target.board.key === board.key ? 'filled' : 'tonal'}
                size="small"
                onPress={() => setChoice(board.key)}
                disabled={disabled}
              />
            ))}
          </View>
        </>
      ) : (
        <Text variant="headline">{target.label}</Text>
      )}
      <SegmentedControl
        accessibilityLabel={t('lights.useFrame')}
        options={[
          { key: 'start', label: t('lights.start') },
          { key: 'middle', label: t('lights.middle') },
          { key: 'end', label: t('lights.end') },
        ]}
        selectedKey={moment}
        onSelect={setMoment}
      />
      {frame === undefined && <ActivityIndicator accessibilityLabel={t('share.loading')} />}
      {frame === null && <Text>{t('lights.unavailable')}</Text>}
      {frame && (
        <LightGrid key={gridKey} frame={frame} {...grid}>
          {(ids) => <Results target={target} ids={ids} renderClimb={renderClimb} />}
        </LightGrid>
      )}
    </>
  );
}

export default function LightPicker(props: Props) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const { data: active } = useActiveBoard();
  const isVisible = useIsBoardConfigVisible();
  const [downloads] = useSetting('syncEnabledBoards');
  const [targets, setTargets] = useState<LitHoldTarget[] | null>();
  useEffect(() => {
    let current = true;
    setTargets(undefined);
    const withdrawn = new Set<number>();
    let clearWalls = false;
    const keep = (target: LitHoldTarget) =>
      target.board.config.boardName !== 'spray' || (!clearWalls && !withdrawn.has(target.board.config.layoutId));
    const forget = subscribeToSprayWallWithdrawals((layoutId) => {
      if (layoutId === undefined) {
        clearWalls = true;
      } else {
        withdrawn.add(layoutId);
      }
      setTargets((previous) => (previous ? previous.filter(keep) : previous));
    });
    void listLitHoldTargets(active, isVisible).then(
      (found) => {
        if (current) {
          setTargets(found.filter(keep));
        }
      },
      () => {
        if (current) {
          setTargets(null);
        }
      },
    );
    return () => {
      current = false;
      forget();
    };
  }, [active, isVisible, downloads]);
  return (
    <ReadableColumn style={styles.column}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[5] }]}>
        {targets === undefined && <ActivityIndicator accessibilityLabel={t('share.loading')} />}
        {targets === null && <Text>{t('lights.failed')}</Text>}
        {targets?.length === 0 && <Text>{t('lights.none')}</Text>}
        {!!targets?.length && (
          <View pointerEvents={props.disabled ? 'none' : 'auto'} style={styles.body}>
            <FrameSearch {...props} targets={targets} />
          </View>
        )}
      </ScrollView>
    </ReadableColumn>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1 },
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  body: { gap: spacing[3] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
