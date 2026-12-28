import { MOONBOARD_LAYOUTS } from '@boardsesh/board-config';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { holdName } from '@boardsesh/active-holds';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import {
  listLitHoldTargets,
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

function Results({ target, ids, renderClimb }: { target: LitHoldTarget; ids: number[]; renderClimb: RenderClimb }) {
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
            {match.exact ? t('lights.exact') : t('lights.extras', { holds: match.missingIds.map(holdName).join(', ') })}
          </Text>
          {renderClimb(match)}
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
        <LightGrid
          key={target.board.key + moment}
          frame={frame}
          rows={target.rows}
          firstRow={target.board.config.layoutId === MOONBOARD_LAYOUTS['mini-moonboard-2020'].id ? 2 : 1}
        >
          {(ids) => <Results key={ids.join(',')} target={target} ids={ids} renderClimb={renderClimb} />}
        </LightGrid>
      )}
    </>
  );
}

export default function LightPicker(props: Props) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const { data: active } = useActiveBoard();
  const [targets, setTargets] = useState<LitHoldTarget[] | null>();
  useEffect(() => {
    let current = true;
    void listLitHoldTargets(active).then(
      (found) => {
        if (current) {
          setTargets(found);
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
    };
  }, [active]);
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
