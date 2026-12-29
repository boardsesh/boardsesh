import type { LightSignal } from '@boardsesh/active-holds';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TitleResults } from './FrameTitles';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import { searchMoonFrame, type LitHoldTarget } from '../../lib/which-climb/lit-holds';
import { readMoonFrame } from '../../lib/which-climb/moon-frame';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import type { ClimbItem } from '../../lib/which-climb/which-climb-list';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';

type Scan = {
  target: LitHoldTarget;
  frame: VideoGridFrame;
  lineUp: LineUp;
  cells: readonly LightSignal[];
};

async function suggest({ target, frame, lineUp, cells }: Scan, signal: AbortSignal) {
  const ranking = await readMoonFrame(frame, target, lineUp, cells, signal);
  return ranking && !signal.aborted ? searchMoonFrame(target, ranking) : [];
}

/** This list disappears on the first edit. A suggestion never sets a
 * ring or attaches a video without the climber choosing the climb. */
export function FrameSuggestions({
  target,
  frame,
  lineUp,
  cells,
  renderClimb,
}: Scan & { renderClimb: (item: ClimbItem) => ReactElement }) {
  const { t } = useTranslation('video');
  const scan = useMemo(() => ({ target, frame, lineUp, cells }), [target, frame, lineUp, cells]);
  const [result, setResult] = useState<{ scan: Scan; matches: Awaited<ReturnType<typeof suggest>> }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void suggest(scan, controller.signal)
        .catch(() => [])
        .then((matches) => {
          if (!controller.signal.aborted) {
            setResult({ scan, matches });
          }
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [scan]);
  if (result?.scan !== scan) {
    return <ActivityIndicator accessibilityLabel={t('share.loading')} />;
  }
  if (!result.matches.length) {
    return <TitleResults />;
  }
  return (
    <>
      <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
        {t('lights.possible')}
      </Text>
      <TitleResults rows={result.matches} renderRow={renderClimb} />
    </>
  );
}
