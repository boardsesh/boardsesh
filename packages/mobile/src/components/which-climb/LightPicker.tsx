import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import { holdName, type LightSignal } from '@boardsesh/active-holds';
import { mirrorLitHolds, searchLitHolds, type LitHoldTarget, type LitHoldMatch } from '../../lib/which-climb/lit-holds';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { View } from 'react-native';
import { storyColors as colors } from '../story-player/story-palette';
import { LightGrid } from './LightGrid';
import { useLightFrame, type LightSource } from './use-light-frame';

type RenderClimb = (item: ClimbItem) => ReactElement;
type Props = {
  source: LightSource;
  target: LitHoldTarget;
  lineUp: LineUp | null;
  atSeconds: number;
  aligned?: VideoGridFrame;
  renderClimb: RenderClimb;
  disabled: boolean;
};

type ResultsProps = { target: LitHoldTarget; ids: number[]; evidence?: LightSignal[]; renderClimb: RenderClimb };
function Results({ target, ids, evidence, renderClimb }: ResultsProps) {
  const { t } = useTranslation('video');
  const [mirror, setMirror] = useState(false);
  const canMirror = useMemo(() => mirrorLitHolds(target, []) !== null, [target]);
  const queryIds = useMemo(() => (mirror ? mirrorLitHolds(target, ids) : ids), [target, mirror, ids]);
  const queryEvidence = useMemo(() => {
    if (!mirror || !evidence) {
      return evidence;
    }
    const partners = mirrorLitHolds(
      target,
      evidence.map(({ holdId }) => holdId),
    );
    return partners?.map((holdId, index) => ({ holdId, score: evidence[index].score }));
  }, [target, mirror, evidence]);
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
            key={String(mirror) + String(!!queryEvidence) + queryIds.join(',')}
            target={target}
            ids={queryIds}
            evidence={queryEvidence}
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

function Matches({ target, ids, evidence, renderClimb, mirror }: ResultsProps & { mirror: boolean }) {
  const { t } = useTranslation('video');
  const [matches, setMatches] = useState<LitHoldMatch[] | null>();
  useEffect(() => {
    // A couple of quick corrections should cost one catalogue read.
    let current = true;
    const timer = setTimeout(() => {
      void searchLitHolds(target, ids, evidence).then(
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
  }, [target, ids, evidence]);
  if (matches === undefined) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!matches?.length) {
    return <Text color={colors.secondaryLabel}>{matches ? t('lights.noMatch') : t('lights.failed')}</Text>;
  }
  function label(positions: number[]) {
    const displayed = mirror ? (mirrorLitHolds(target, positions) ?? positions) : positions;
    return displayed.map((id) => (target.rows ? holdName(id) : '#' + id)).join(', ');
  }
  return (
    <>
      {matches.map((match) => (
        <View key={match.key}>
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
          {renderClimb(mirror ? { ...match, board: { ...match.board, isMirror: true } } : match)}
        </View>
      ))}
    </>
  );
}

function ScannedGrid({ source, target, lineUp, atSeconds, aligned, renderClimb }: Props & { lineUp: LineUp }) {
  const { t } = useTranslation('video');
  const frame = useLightFrame(source, atSeconds, aligned);
  if (frame === undefined) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!frame) {
    return <Text>{t('lights.unavailable')}</Text>;
  }
  return (
    <LightGrid target={target} scan={{ lineUp, frame }}>
      {(ids, evidence) => <Results target={target} ids={ids} evidence={evidence} renderClimb={renderClimb} />}
    </LightGrid>
  );
}

export default function LightPicker(props: Props) {
  const { target, lineUp, renderClimb, disabled } = props;
  return (
    <View style={{ flex: 1 }} pointerEvents={disabled ? 'none' : 'auto'}>
      {lineUp ? (
        <ScannedGrid {...props} lineUp={lineUp} />
      ) : (
        <LightGrid target={target}>
          {(ids) => <Results target={target} ids={ids} renderClimb={renderClimb} />}
        </LightGrid>
      )}
    </View>
  );
}
