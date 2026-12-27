import { Fragment } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { layoutOf, type VideoEdit, type VideoLayout } from '@boardsesh/video-edit';
import { SegmentedControl } from '../SegmentedControl';
import { HoldButton } from '../video-compare/HoldButton';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import { EditorHint } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { hiddenWays, stepFocus, type HiddenWay } from './video-focus';

type LayoutPanelProps = {
  edit: VideoEdit;
  /** The edit at this very moment, for a button that is held down. */
  read: () => VideoEdit;
  aspect: number;
  tools: EditorTools;
};

/** All of the video, or as much as fills the frame, and then which part of it. */
export function LayoutPanel({ edit, read, aspect, tools }: LayoutPanelProps) {
  const { t } = useTranslation('video');
  const layout = layoutOf(edit, aspect);
  const ways = hiddenWays(aspect, layout);
  const step = (way: HiddenWay, by: -1 | 1) => {
    const next = stepFocus(layoutOf(read(), aspect), way, by);
    tools.setLayout(next, 'focus step');
    const percent = Math.round((way === 'across' ? next.focusX : next.focusY) * 100);
    AccessibilityInfo.announceForAccessibility(t('compare.fadeValue', { percent }));
  };
  const buttons = {
    across: (
      <Fragment key="across">
        <HoldButton icon="arrow.left" label={t('editor.focus.left')} onStep={() => step('across', -1)} />
        <HoldButton icon="arrow.right" label={t('editor.focus.right')} onStep={() => step('across', 1)} />
      </Fragment>
    ),
    down: (
      <Fragment key="down">
        <HoldButton icon="arrow.up" label={t('editor.focus.up')} onStep={() => step('down', -1)} />
        <HoldButton icon="arrow.down" label={t('editor.focus.down')} onStep={() => step('down', 1)} />
      </Fragment>
    ),
  };
  return (
    <>
      <View style={styles.shape}>
        <SegmentedControl<VideoLayout['fit']>
          accessibilityLabel={t('editor.layout')}
          options={[
            { key: 'fill', label: t('editor.fill') },
            { key: 'fit', label: t('editor.fit') },
          ]}
          selectedKey={layout.fit}
          onSelect={tools.setFit}
        />
      </View>
      <EditorHint after={ways.map((way) => buttons[way])}>
        {ways.length > 0 ? t('editor.focusHint') : t('editor.allShows')}
      </EditorHint>
    </>
  );
}

const styles = StyleSheet.create({ shape: { height: STRIP_HEIGHT, justifyContent: 'center' } });
