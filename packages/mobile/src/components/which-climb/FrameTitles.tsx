import type { SharedRef } from 'expo-modules-core/types';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { titleReader } from '../../lib/which-climb/title-reader';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import { pickWords } from '../../lib/which-climb/screenshot-title';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { FrameTitleContext, useFrameTitle, type Named, type Title, type Caption } from './frame-title-context';
import { sameSource, matchesDownload, type LightSource } from './light-video';

type Source = { target: LitHoldTarget; source: LightSource };
type Result = { scope: object; title?: Title; status?: Caption['status'] };

// The editor stays mounted while the scan covers it. Both show the same
// local suggestion, including when the opening frame has no grid at all.
export function FrameTitles({
  input,
  renderClimb,
  children,
}: {
  input?: Source;
  renderClimb: Caption['renderClimb'];
  children: ReactNode;
}) {
  // A completed download can recreate all targets. Reuse the same
  // identity as the scan so it doesn't cancel a pending screenshot.
  const [scope, setScope] = useState(input);
  if (
    scope !== input &&
    (!scope ||
      !input ||
      !sameSource(scope.source, input.source) ||
      !matchesDownload(scope.target, input.target) ||
      scope.target.board.config.angle !== input.target.board.config.angle)
  ) {
    setScope(input);
  }
  const target = scope?.target;
  const readFrameWords = target && titleReader();
  const revision = useRef(0);
  const [result, setResult] = useState<Result>();
  const clear = useCallback(() => {
    revision.current++;
    setResult(undefined);
  }, []);
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [scope],
  );

  const lookup = useCallback(
    async (still?: SharedRef<'image'>) => {
      if (!scope || !readFrameWords) {
        return;
      }
      // Opening the picker does not supersede the video. Only a successful
      // screenshot match takes precedence over a pending opening frame.
      const request = revision.current;
      const current = () =>
        revision.current === request && (!('archive' in scope.source) || scope.source.archive.current());
      if (!current()) {
        return;
      }
      if (!still) {
        setResult((previous) => ({
          scope,
          status: 'picking',
          title: previous?.scope === scope ? previous.title : undefined,
        }));
      }
      try {
        const lines = still ? await readFrameWords(still) : await pickWords(readFrameWords, current);
        if (!current()) {
          return;
        }
        if (!lines) {
          setResult((previous) => (previous?.scope === scope ? { scope, title: previous.title } : undefined));
          return;
        }
        const { searchFrameTitle } = await import('../../lib/which-climb/lit-holds');
        if (!current()) {
          return;
        }
        const match = await searchFrameTitle(scope.target, lines);
        if (!current()) {
          return;
        }
        if (match) {
          if (!still) {
            revision.current++;
          }
          setResult((previous) => ({
            scope,
            status: still && previous?.scope === scope ? previous.status : undefined,
            title: { match, screenshot: !still },
          }));
          return;
        }
      } catch {
        // Recognition is optional. Never log a file path or text from a frame.
      }
      if (!still && current()) {
        setResult((previous) => ({
          scope,
          status: 'empty',
          title: previous?.scope === scope ? previous.title : undefined,
        }));
      }
    },
    [scope, readFrameWords],
  );
  const active = result?.scope === scope ? result : undefined;
  const caption =
    target && readFrameWords
      ? {
          inspect: lookup,
          clear,
          pick: () => {
            void lookup();
          },
          status: active?.status,
          title: active?.title,
          renderClimb,
        }
      : null;
  return <FrameTitleContext.Provider value={caption}>{children}</FrameTitleContext.Provider>;
}

export function useScreenshotAction() {
  const caption = useFrameTitle();
  const { t } = useTranslation('video');
  if (!caption) {
    return null;
  }
  const busy = caption.status === 'picking';
  return { label: busy ? t('share.loading') : t('lights.pickScreenshot'), busy, onPress: caption.pick };
}

/** If the lights already found this climb, move that row up with its
 * direction, history and missing holds intact. Never duplicate a climb. */
export function TitleResults<Row extends Named>({
  rows,
  renderRow,
  enabled = true,
}: {
  rows?: readonly Row[];
  renderRow?: (item: Row) => ReactNode;
  enabled?: boolean;
}) {
  const { t } = useTranslation('video');
  const caption = useFrameTitle();
  const title = enabled ? caption?.title : undefined;
  const shared = title && rows?.find((row) => row.climb.uuid === title.match.climb.uuid);
  return (
    <>
      {enabled && caption?.status === 'empty' && (
        <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
          {t('lights.noTitle')}
        </Text>
      )}
      {title && (
        <View>
          <Text variant="footnote" emphasized color={colors.accent} accessibilityLiveRegion="polite">
            {title.screenshot ? t('lights.screenshotName') : t('lights.videoName')}
          </Text>
          {shared && renderRow ? renderRow(shared) : caption?.renderClimb(title.match)}
        </View>
      )}
      {rows
        ?.filter((row) => row !== shared)
        .map((row) => (
          <View key={row.key}>{renderRow?.(row)}</View>
        ))}
    </>
  );
}
