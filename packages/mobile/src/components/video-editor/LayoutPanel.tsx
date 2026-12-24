import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { layoutOf, type VideoEdit, type VideoLayout } from '@boardsesh/video-edit';
import { SegmentedControl } from '../SegmentedControl';
import { HoldButton } from '../video-compare/HoldButton';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import { EditorHint } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { hiddenWay, stepFocus } from './video-focus';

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
  const way = hiddenWay(aspect, layout);
  const step = (by: -1 | 1) => {
    if (!way) {
      return;
    }
    const next = stepFocus(layoutOf(read(), aspect), way, by);
    tools.setLayout(next, 'focus step');
    const percent = Math.round((way === 'across' ? next.focusX : next.focusY) * 100);
    AccessibilityInfo.announceForAccessibility(t('compare.fadeValue', { percent }));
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
      <EditorHint
        after={
          way ? (
            <>
              <HoldButton
                icon={way === 'across' ? 'arrow.left' : 'arrow.up'}
                label={way === 'across' ? t('editor.focus.left') : t('editor.focus.up')}
                onStep={() => step(-1)}
              />
              <HoldButton
                icon={way === 'across' ? 'arrow.right' : 'arrow.down'}
                label={way === 'across' ? t('editor.focus.right') : t('editor.focus.down')}
                onStep={() => step(1)}
              />
            </>
          ) : undefined
        }
      >
        {way ? t('editor.focusHint') : t('editor.allShows')}
      </EditorHint>
    </>
  );
}

const styles = StyleSheet.create({ shape: { height: STRIP_HEIGHT, justifyContent: 'center' } });
