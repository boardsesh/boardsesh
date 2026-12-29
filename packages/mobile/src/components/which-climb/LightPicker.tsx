import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { holdName, type LightSignal } from '@boardsesh/active-holds';
import type { LitHistory } from '../../lib/which-climb/lit-history';
import {
  litMirrorMap,
  searchLitHolds,
  type LitHoldTarget,
  type LitHoldMatch,
  type LitOrientation,
} from '../../lib/which-climb/lit-holds';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { SegmentedControl } from '../SegmentedControl';
import { View } from 'react-native';
import { storyColors as colors } from '../story-player/story-palette';
import { LightGrid } from './LightGrid';
import { FrameSuggestions } from './FrameSuggestions';
import { useFrameTitle } from './frame-title-context';
import { TitleResults } from './FrameTitles';
import { useLightFrame, type LightSource } from './use-light-frame';

type RenderClimb = (item: ClimbItem) => ReactElement;
type Props = {
  source: LightSource;
  target: LitHoldTarget;
  lineUp: LineUp | null;
  atSeconds: number;
  aligned?: VideoGridFrame;
  history?: LitHistory;
  renderClimb: RenderClimb;
  disabled: boolean;
};

type ResultsProps = {
  target: LitHoldTarget;
  ids: number[];
  evidence?: LightSignal[];
  history?: LitHistory;
  renderClimb: RenderClimb;
};
function SearchGrid({
  target,
  scan,
  history,
  renderClimb,
}: Pick<Props, 'target' | 'renderClimb' | 'history'> & { scan?: { lineUp: LineUp; frame: VideoGridFrame } }) {
  const { t } = useTranslation('video');
  // Keep the chosen direction through a correction that temporarily drops below three holds.
  const [side, setSide] = useState<LitOrientation>('both');
  const partners = useMemo(() => litMirrorMap(target), [target]);
  return (
    <LightGrid
      target={target}
      scan={scan}
      allowPair={!!history?.size}
      manualDirection={partners !== null && side !== 'both'}
      suggestions={
        scan &&
        ((cells) => (
          <FrameSuggestions
            target={target}
            frame={scan.frame}
            lineUp={scan.lineUp}
            cells={cells}
            renderClimb={renderClimb}
          />
        ))
      }
    >
      {(ids, evidence) => {
        const canMirror = partners !== null;
        const mirror = canMirror && side === 'mirrored';
        const chooseSide = canMirror && !!evidence;
        const orientation = mirror || chooseSide ? side : 'filmed';
        const canSearch = !mirror || ids.every((id) => partners.has(id));
        return (
          <>
            {chooseSide && (
              <SegmentedControl
                accessibilityLabel={t('lights.orientation')}
                options={[
                  { key: 'both', label: t('lights.both') },
                  { key: 'filmed', label: t('lights.filmed') },
                  { key: 'mirrored', label: t('attempts.mirror') },
                ]}
                selectedKey={side}
                onSelect={setSide}
              />
            )}
            {canMirror && !chooseSide && (
              <Button
                title={mirror ? t('lights.original') : t('lights.mirror')}
                variant="tonal"
                size="small"
                onPress={() => setSide(mirror ? 'filmed' : 'mirrored')}
              />
            )}
            {canSearch ? (
              <>
                {mirror && <Text color={colors.secondaryLabel}>{t('lights.mirrorHint')}</Text>}
                <Matches
                  key={orientation + String(!!evidence) + ids.join(',')}
                  target={target}
                  ids={ids}
                  evidence={evidence}
                  history={evidence && history?.size ? history : undefined}
                  orientation={orientation}
                  renderClimb={renderClimb}
                />
              </>
            ) : (
              <Text color={colors.secondaryLabel}>{t('lights.mirrorMissing')}</Text>
            )}
          </>
        );
      }}
    </LightGrid>
  );
}

function Matches({
  target,
  ids,
  evidence,
  history,
  renderClimb,
  orientation,
}: ResultsProps & { orientation: LitOrientation }) {
  const { t } = useTranslation('video');
  const [result, setResult] = useState<{ history?: LitHistory; matches: LitHoldMatch[] | null }>();
  useEffect(() => {
    // A couple of quick corrections should cost one catalogue read.
    let current = true;
    const timer = setTimeout(() => {
      void searchLitHolds(target, ids, evidence, orientation, history).then(
        (found) => {
          if (current) {
            setResult({ history, matches: found });
          }
        },
        () => {
          if (current) {
            setResult({ history, matches: null });
          }
        },
      );
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [target, ids, evidence, orientation, history]);
  const caption = useFrameTitle();
  const matches = result?.history === history ? result?.matches : undefined;
  if (matches === undefined) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!matches?.length) {
    const empty = matches ? t('lights.noMatch') : t('lights.failed');
    return (
      <>
        <TitleResults enabled={!!evidence} />
        {!(evidence && caption?.title) && (
          <Text color={colors.secondaryLabel}>{matches && ids.length === 2 ? t('lights.addThird') : empty}</Text>
        )}
      </>
    );
  }
  function label(positions: number[]) {
    return positions.map((id) => (target.rows ? holdName(id) : '#' + id)).join(', ');
  }
  return (
    <>
      <TitleResults
        rows={matches}
        enabled={!!evidence}
        renderRow={(match) => (
          <View key={match.key}>
            {history?.has(match.climb.uuid) && (
              <Text variant="footnote" emphasized color={colors.accent}>
                {history.get(match.climb.uuid)?.source === 'display' ? t('lights.displayed') : t('lights.logged')}
              </Text>
            )}
            {match.exact && (
              <Text variant="footnote" emphasized color={colors.accent}>
                {t('lights.exact')}
              </Text>
            )}
            {match.skippedIds.length > 0 && (
              <Text variant="footnote" emphasized color={colors.secondaryLabel}>
                {t('lights.skips', { holds: label(match.skippedIds) })}
              </Text>
            )}
            {match.missingIds.length > 0 && (
              <Text variant="footnote" emphasized color={colors.secondaryLabel}>
                {t('lights.extras', { holds: label(match.missingIds) })}
              </Text>
            )}
            {renderClimb(match)}
          </View>
        )}
      />
    </>
  );
}

function ScannedGrid({ source, target, lineUp, atSeconds, aligned, renderClimb, history }: Props & { lineUp: LineUp }) {
  const { t } = useTranslation('video');
  const frame = useLightFrame(source, atSeconds, aligned);
  if (frame === undefined) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!frame) {
    return <Text>{t('lights.unavailable')}</Text>;
  }
  return <SearchGrid target={target} scan={{ lineUp, frame }} history={history} renderClimb={renderClimb} />;
}

export default function LightPicker(props: Props) {
  const { target, lineUp, renderClimb, disabled } = props;
  return (
    <View style={{ flex: 1 }} pointerEvents={disabled ? 'none' : 'auto'}>
      {lineUp ? <ScannedGrid {...props} lineUp={lineUp} /> : <SearchGrid target={target} renderClimb={renderClimb} />}
    </View>
  );
}
