import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticLight } from '../../../lib/haptics';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Card } from '../../Card';
import { CardActionRow, type CardAction } from '../../CardActionRow';
import { CARD_ACTIONS_STACK_FONT_SCALE } from '../../card-action-row-layout';
import { Icon } from '../../Icon';
import { NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { ProgressTrack } from '../../task-progress/ProgressTrack';
import { Text } from '../../Text';
import type { HomeImportProgress, HomeImportState } from './home-import-state';
import { MOST_STILLS } from './most-stills';

export type HomeImportHeroViewProps = {
  state: HomeImportState;
  /** Pictures of the videos, each hidden from session replays by whoever makes it. */
  stills: readonly ReactNode[];
  /** Opens the import where it is. */
  onOpen: () => void;
  onRetry?: () => void;
  onPost?: () => void;
  /** Takes the import off the list of tasks, and so off Home. Only once it is over. */
  onHide?: () => void;
};

/**
 * Never filled: the board card right above has the one filled button of the first screen. `tonal` is violet on Android,
 * so the neutral one is `outlined`. The safe area as on the board card.
 */
const QUIET = { variant: 'outlined', ignoreContainerSafeArea: true } as const;

/** Home's import card, for every state and with no live reads. */
export function HomeImportHeroView(props: HomeImportHeroViewProps) {
  const { state } = props;
  return (
    <Card>
      <View testID="home-import-hero">
        {state.kind === 'done' || state.kind === 'ended' ? (
          <OverBody {...props} state={state} />
        ) : (
          <OpenBody {...props} state={state} />
        )}
      </View>
    </Card>
  );
}

type OverState = Extract<HomeImportState, { kind: 'done' | 'ended' }>;
type OpenState = Exclude<HomeImportState, OverState>;

/** The words of the card. One stop for a screen reader, with the numbers in it. */
function Words({ lines, progress }: { lines: Lines; progress?: HomeImportProgress | null }) {
  const { systemColors } = useTheme();
  const { over, title, detail } = lines;
  return (
    <>
      {over ? (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {over}
        </Text>
      ) : null}
      <Text variant="title3" emphasized color={systemColors.label}>
        {title}
      </Text>
      {detail ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.numbers}>
          {detail}
        </Text>
      ) : null}
      {progress ? (
        <View style={styles.track}>
          <ProgressTrack progress={progress.fraction} tone={progress.tone} accessibilityLabel={title} decorative />
        </View>
      ) : null}
    </>
  );
}
type Lines = { over?: string; title: string; detail?: string | null };
const spokenLines = ({ over, title, detail }: Lines) => [over, title, detail?.trim()].filter(Boolean).join(', ');

function OpenBody({ state, stills, onOpen, onHide }: HomeImportHeroViewProps & { state: OpenState }) {
  const { t } = useTranslation('video');
  const { fontScale } = useWindowDimensions();
  // Beside the pictures there is no room for words this large.
  const isStacked = fontScale >= CARD_ACTIONS_STACK_FONT_SCALE;
  const over = t('wizard.home.title');
  const row = isStacked ? styles.stack : styles.row;
  const column = isStacked ? styles.text : [styles.text, styles.fill];

  if (state.kind === 'importing' && !state.canCheck) {
    const lines = { over, title: state.title, detail: state.status };
    return (
      <PressableSurface
        onPress={() => {
          hapticLight();
          onOpen();
        }}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={spokenLines(lines)}
        accessibilityHint={t('wizard.home.openHint')}
        style={row}
        testID="home-import-open"
      >
        <Fan stills={stills} />
        <View style={column}>
          <Words lines={lines} progress={state.progress} />
        </View>
        {isStacked ? null : <NavigationChevron />}
      </PressableSurface>
    );
  }

  const isLook = state.kind === 'look';
  const filed = isLook && state.filed ? t('check.filed', { count: state.filed }) : null;
  const status = state.kind === 'question' ? null : state.status;
  const lines = {
    over,
    title: isLook ? t('check.needLook', { count: state.count }) : state.title,
    detail: [filed, status].filter(Boolean).join(' · '),
  };
  return (
    <View style={row}>
      <Fan stills={stills} />
      <View style={column}>
        <View style={styles.head}>
          <View accessible accessibilityLabel={spokenLines(lines)} style={[styles.text, styles.fill]}>
            <Words lines={lines} progress={state.kind === 'question' ? null : state.progress} />
          </View>
          {onHide ? <HideButton onHide={onHide} /> : null}
        </View>
        <CardActionRow
          primary={{ ...QUIET, title: t('wizard.home.carryOn'), onPress: onOpen, testID: 'home-import-carry-on' }}
          style={styles.actions}
        />
      </View>
    </View>
  );
}

function OverBody({ state, stills, onOpen, onRetry, onPost, onHide }: HomeImportHeroViewProps & { state: OverState }) {
  const { t } = useTranslation('video');
  const { fontScale } = useWindowDimensions();
  const isStacked = fontScale >= CARD_ACTIONS_STACK_FONT_SCALE;
  const isDone = state.kind === 'done';
  const toPost = isDone ? state.toPost : 0;
  // The line keeps its room while the sends are being counted, and without any.
  const ready = toPost ? t('wizard.home.ready', { count: toPost }) : NO_WORDS;
  // So do the pictures.
  const pictures = isDone && !stills.length ? Math.min(MOST_STILLS, state.places) : stills.length;
  const lines: Lines = {
    title: state.title,
    detail: state.kind === 'ended' ? state.status : ready,
  };
  const action = ((): CardAction => {
    if (toPost && onPost) {
      return { title: t('wizard.done.post', { count: toPost }), onPress: onPost, testID: 'home-import-post' };
    }
    if (state.kind === 'ended' && state.canRetry && onRetry) {
      return { title: t('wizard.pick.again'), onPress: onRetry, testID: 'home-import-retry' };
    }
    return { title: t('wizard.home.see'), onPress: onOpen, testID: 'home-import-see' };
  })();
  // Where the button does something else, the words are the way into the import.
  const isWayIn = action.onPress !== onOpen;
  return (
    <>
      <View style={styles.head}>
        {isWayIn ? (
          <PressableSurface
            onPress={() => {
              hapticLight();
              onOpen();
            }}
            feedback="opacity"
            accessibilityRole="button"
            accessibilityLabel={spokenLines(lines)}
            accessibilityHint={t('wizard.home.openHint')}
            style={[styles.text, styles.fill, styles.target]}
            testID="home-import-open"
          >
            <Words lines={lines} />
          </PressableSurface>
        ) : (
          <View accessible accessibilityLabel={spokenLines(lines)} style={[styles.text, styles.fill]}>
            <Words lines={lines} />
          </View>
        )}
        {onHide ? <HideButton onHide={onHide} /> : null}
      </View>
      {/* Its own row, not the button's `leading`: which of the two gets a line would change with the label. */}
      <View style={[styles.foot, isStacked ? styles.stack : styles.row]}>
        {pictures ? <Strip stills={stills} count={pictures} isWide={!isStacked} /> : null}
        <View style={isStacked ? undefined : styles.button}>
          <CardActionRow primary={{ ...QUIET, ...action }} />
        </View>
      </View>
    </>
  );
}

function HideButton({ onHide }: { onHide: () => void }) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onHide}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={t('wizard.home.hide')}
      style={styles.hide}
      testID="home-import-hide"
    >
      <Icon name="close" size={16} color={systemColors.secondaryLabel} />
    </PressableSurface>
  );
}

/** Up to three videos, the first in front. An empty one until there is a picture, so the card keeps its height. */
function Fan({ stills }: { stills: readonly ReactNode[] }) {
  const { systemColors } = useTheme();
  const shown = stills.length
    ? stills.slice(0, FAN.length)
    : [<Icon key="none" name="video" size={26} color={systemColors.secondaryLabel} />];
  return (
    <View
      style={styles.fan}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="home-import-fan"
    >
      {shown
        .map((still, place) => (
          <View key={FAN[place].left} style={[styles.sheet, FAN[place], { backgroundColor: systemColors.fill }]}>
            {still}
          </View>
        ))
        .reverse()}
    </View>
  );
}

/** `count` places, empty until their pictures are there. What doesn't fit beside the button is cut off. */
function Strip({ stills, count, isWide }: { stills: readonly ReactNode[]; count: number; isWide: boolean }) {
  const { systemColors } = useTheme();
  return (
    <View
      style={[styles.strip, isWide && styles.fill]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="home-import-strip"
    >
      {Array.from({ length: count }, (_, place) => (
        <View key={place} style={[styles.small, { backgroundColor: systemColors.fill }]}>
          {stills[place]}
        </View>
      ))}
    </View>
  );
}

/** An empty line, as tall as one with words at any text size. */
const NO_WORDS = '\u00A0';

/** From the front to the back. */
const FAN = [
  { left: 10, transform: [{ rotate: '-5deg' }] },
  { left: 24, transform: [{ rotate: '2deg' }] },
  { left: 38, transform: [{ rotate: '9deg' }] },
];

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  stack: { alignItems: 'stretch', gap: spacing[3] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  fill: { flex: 1 },
  text: { minWidth: 0, gap: spacing[1] },
  target: { minHeight: 44 },
  numbers: { fontVariant: ['tabular-nums'] },
  track: { paddingTop: spacing[1] },
  actions: { marginTop: spacing[3] },
  // The whole target, pulled into the card's own padding so the cross lines up with its edge.
  hide: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -spacing[3],
    marginEnd: -spacing[3],
  },
  fan: { width: 128, height: 160, flexShrink: 0 },
  sheet: {
    position: 'absolute',
    top: 10,
    width: 78,
    height: 140,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  foot: { marginTop: spacing[3], justifyContent: 'flex-end' },
  button: { flexShrink: 0 },
  strip: { flexDirection: 'row', gap: 6, overflow: 'hidden' },
  small: { flexShrink: 0, width: 42, height: 75, borderRadius: borderRadius.sm, overflow: 'hidden' },
});
