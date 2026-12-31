import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SuggestedBy } from '../../lib/attempts/check-questions/types';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { BottomActionBar } from '../BottomActionBar';
import { Icon } from '../Icon';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { AnswerList, type AnswerListProps } from './AnswerList';
import { InlineUndo } from '../InlineUndo';
import type { LastAnswerLine } from './use-last-answer';

/** From here the video goes beside its question. */
const WIDE = 700;

export type CheckChoice = { id: string; label: string; suggestedBy: SuggestedBy | null };
/** What there is to do with the video itself, whatever is asked about it. */
export type CheckMenu = {
  /** The video on screen, so that a menu opened over another one does nothing. */
  id: string;
  /** Only when the question asks for a climb for several videos. */
  onChooseClimb: (() => void) | null;
  /** Null where no video can be split. */
  onSplit: (() => void) | null;
  onRemove: () => void;
};
type ViewProps = {
  position: { index: number; total: number };
  filed: number;
  needLook: number;
  /** Under the numbers: a question of the import itself is open, or an answer that could not be written. */
  notice: string | null;
  last?: LastAnswerLine | null;
  menu?: CheckMenu;
  player: ReactNode;
  /** The other videos of the same question. */
  strip?: ReactNode;
  question: string;
  /** What the question is about: the climb. */
  about?: ReactNode;
  /** The cut that this video gets, and the way to keep all of it. */
  trimmed?: { time: string; onUndo: () => void } | null;
  /** The one row there is to tap. */
  row?: ReactNode;
  /** Climbs to choose from. */
  climbs?: Pick<AnswerListProps, 'answers' | 'renderAnswer'>;
  /** Two answers of equal standing go to the bottom, under a thumb. */
  choices?: readonly CheckChoice[];
  onAnswer: (id: string) => void;
  onSkip: () => void;
  onClose: () => void;
};

function VideoMenu({ id, onChooseClimb, onSplit, onRemove }: CheckMenu) {
  const { t } = useTranslation('video');
  const rows = useMemo(
    () => [
      ...(onChooseClimb
        ? [{ label: t('check.whichClimb.thisVideo'), systemIcon: 'magnifyingglass', run: onChooseClimb }]
        : []),
      ...(onSplit ? [{ label: t('check.adjustSplit'), systemIcon: 'scissors', run: onSplit }] : []),
      { label: t('check.remove'), systemIcon: 'trash', destructive: true, run: onRemove },
    ],
    [t, onChooseClimb, onSplit, onRemove],
  );
  const actions = useMemo(() => rows.map(({ run: _run, ...action }) => action), [rows]);
  return (
    <AppMenu
      iconName="more"
      accessibilityLabel={t('check.options')}
      menuKey={JSON.stringify([id, !!onChooseClimb, !!onSplit])}
      actions={actions}
      onSelectIndex={(index) => rows[index]?.run()}
    />
  );
}

/** One question at a time: the video, what is asked, and the answers. */
export function CheckView(props: ViewProps) {
  const { position, filed, needLook, notice, player, strip, question, about, row, climbs, choices } = props;
  const { last, menu, trimmed, onAnswer, onSkip, onClose } = props;
  const { t } = useTranslation('video');
  const { width, height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const isWide = width >= WIDE && width > height * 0.8;
  const sources = {
    log: t('check.source.log'),
    scan: t('check.source.scan'),
    model: t('check.source.model'),
    wall: t('check.source.wall'),
  } satisfies Record<SuggestedBy, string>;
  const source = choices?.find(({ suggestedBy }) => suggestedBy)?.suggestedBy;
  const summary = [filed ? t('check.filed', { count: filed }) : null, t('check.needLook', { count: needLook })]
    .filter(Boolean)
    .join(' · ');
  const paddingBottom = choices ? spacing[2] : bottom + spacing[4];
  const head = (
    <>
      <Text variant="title2" emphasized accessibilityRole="header" color={colors.label}>
        {question}
      </Text>
      {about}
      {trimmed ? (
        <InlineUndo
          line={t('check.trimmed', { time: trimmed.time })}
          action={t('check.undoTrim')}
          onPress={trimmed.onUndo}
          testID="check-trimmed"
        />
      ) : null}
    </>
  );
  return (
    <>
      <SheetTopBar
        title={t('check.position', position)}
        leading={{ kind: 'close', onPress: onClose }}
        trailing={{ label: t('bulk.skip'), kind: 'forward', onPress: onSkip, testID: 'check-skip' }}
        trailingAccessory={menu ? <VideoMenu {...menu} /> : undefined}
      />
      <Text variant="subheadline" color={colors.secondaryLabel} style={styles.summary} testID="check-summary">
        {summary}
      </Text>
      {last ? (
        <InlineUndo
          line={last.line}
          action={t('bulk.undo')}
          accessibilityLabel={t('check.last.undo')}
          onPress={last.onUndo}
          isCentred
          testID="check-last"
        />
      ) : null}
      {notice ? (
        <View style={styles.notice} accessibilityRole="alert">
          <Icon name="error" size={18} color={colors.error} />
          <Text variant="subheadline" color={colors.label} style={styles.words}>
            {notice}
          </Text>
        </View>
      ) : null}
      <View style={isWide ? styles.beside : styles.stacked}>
        <View style={styles.video}>
          <View style={styles.player}>{player}</View>
          {strip}
        </View>
        <View style={isWide ? styles.panel : styles.below}>
          {climbs ? (
            <AnswerList {...climbs} head={head} paddingBottom={paddingBottom} />
          ) : (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={[styles.answers, isWide && styles.middle, { paddingBottom }]}
              alwaysBounceVertical={false}
            >
              {head}
              {row}
            </ScrollView>
          )}
          {choices ? (
            <BottomActionBar
              placement="screen"
              layout="row"
              emphasis="none"
              note={
                source ? (
                  <Text variant="footnote" color={colors.secondaryLabel} style={styles.source}>
                    {sources[source]}
                  </Text>
                ) : undefined
              }
              actions={choices.map(({ id, label, suggestedBy }) => ({
                title: label,
                onPress: () => onAnswer(id),
                suggested: suggestedBy !== null,
                testID: `check-answer-${id}`,
              }))}
              testID="check-answers"
            />
          ) : null}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  summary: { textAlign: 'center', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
  words: { flexShrink: 1 },
  stacked: { flex: 1 },
  beside: { flex: 1, flexDirection: 'row' },
  video: { flex: 1, minHeight: 160, gap: spacing[2] },
  player: { flex: 1, marginHorizontal: spacing[4] },
  // The video keeps what the answers leave, and never less than half with a list of climbs.
  below: { maxHeight: '58%' },
  panel: { width: '44%', maxWidth: 440, justifyContent: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  answers: { gap: spacing[3], paddingHorizontal: spacing[4], paddingTop: spacing[4] },
  middle: { flexGrow: 1, justifyContent: 'center' },
  source: { width: '100%', textAlign: 'center' },
});
