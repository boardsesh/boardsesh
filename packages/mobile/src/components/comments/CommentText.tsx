import { useMemo } from 'react';
import { StyleSheet, type AccessibilityActionEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { piecesOf } from '../../lib/comments/comment-times';
import { useTheme } from '../../providers/theme-provider';
import { Text } from '../Text';

type CommentTextProps = {
  body: string;
  /** How long the video is that it is about. Null for anything else, and then a time is only words. */
  videoSeconds: number | null;
  onGoTo?: (seconds: number) => void;
};

/** What somebody wrote. The moments of the video in it can be tapped, and a screen reader has them as actions. */
export function CommentText({ body, videoSeconds, onGoTo }: CommentTextProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const pieces = useMemo(() => piecesOf(body, onGoTo ? videoSeconds : null), [body, videoSeconds, onGoTo]);
  const times = pieces.flatMap(({ text, seconds }) => (seconds === null ? [] : [{ text, seconds }]));
  const actions = times
    .filter(({ seconds }, index) => times.findIndex((time) => time.seconds === seconds) === index)
    .map(({ text, seconds }) => ({ name: String(seconds), label: t('comments.goTo', { time: text }) }));
  return (
    <Text
      variant="subheadline"
      accessibilityActions={actions}
      onAccessibilityAction={
        actions.length > 0
          ? ({ nativeEvent }: AccessibilityActionEvent) => onGoTo?.(Number(nativeEvent.actionName))
          : undefined
      }
    >
      {pieces.map(({ text, seconds }, index) =>
        seconds === null ? (
          text
        ) : (
          <Text
            // The same time can be in it twice, and nothing in it ever moves.
            key={`${index} ${text}`}
            variant="subheadline"
            emphasized
            color={systemColors.accent}
            style={styles.time}
            accessibilityRole="link"
            onPress={() => onGoTo?.(seconds)}
            suppressHighlighting={false}
          >
            {text}
          </Text>
        ),
      )}
    </Text>
  );
}

const styles = StyleSheet.create({ time: { fontVariant: ['tabular-nums'] } });
