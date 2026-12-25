import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  CARD_CHOICES_MS,
  cardOf,
  MOST_STICKERS,
  stickersOf,
  type StickerKind,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { textStyles } from '../../theme/typography';
import { Text } from '../Text';
import { CompareText } from '../video-compare/CompareText';
import { HoldButton } from '../video-compare/HoldButton';
import { AdjustRow } from './AdjustRow';
import { ChosenRow } from './ChosenRow';
import { EditorChip } from './EditorChip';
import { EditorIconButton } from './EditorIconButton';
import { EditorRow } from './EditorRow';
import type { EditorTools } from './use-editor-tools';
import { useStickerNames } from './use-sticker-names';

/** What climbers put under a send. Any other goes in as text. */
const EMOJI = ['💪', '🔥', '🎉', '🙌', '👏', '⚡', '😅', '🤯', '🥵', '🫠'];

type StickersPanelProps = {
  edit: VideoEdit;
  tools: EditorTools;
  /** There is no board to draw on someone's own wall. */
  hasBoard: boolean;
  /** From the logbook, or null. */
  tries: number | null;
  /** This build can put the board before the video. */
  canOpen: boolean;
};

/** The stickers to pick from, and what to do with the chosen one. */
export function StickersPanel({ edit, tools, hasBoard, tries, canOpen }: StickersPanelProps) {
  const { t } = useTranslation('video');
  const { chosen, row } = tools;
  const isFull = edit.layers.length >= MOST_STICKERS;
  const hint = () => {
    if (isFull) {
      return t('editor.full');
    }
    return edit.layers.length > 0 ? t('editor.tapToChange') : t('editor.pick');
  };
  return (
    <>
      {row === 'adjust' && chosen ? <AdjustRow sticker={chosen} tools={tools} /> : null}
      {row === 'emoji' ? <EmojiRow tools={tools} isFull={isFull} /> : null}
      {row === 'tries' ? <TriesRow tools={tools} /> : null}
      {row === 'length' ? <LengthRow edit={edit} tools={tools} /> : null}
      {row === 'pick' ? <PickRow edit={edit} tools={tools} hasBoard={hasBoard} tries={tries} /> : null}
      <ChosenRow tools={tools} hint={hint()} canOpen={canOpen} />
    </>
  );
}

function PickRow({ edit, tools, hasBoard, tries }: Omit<StickersPanelProps, 'canOpen'>) {
  const { t } = useTranslation('video');
  const { kinds, sentIn } = useStickerNames();
  const stickers = stickersOf(edit);
  const isOn = (kind: StickerKind) => stickers.some((sticker) => sticker.kind === kind);
  const attempts = stickers.find((sticker) => sticker.kind === 'attempts');
  const counted = attempts?.content.tries ?? tries;
  const { pick, openRow } = tools;
  return (
    <EditorRow>
      {hasBoard ? <EditorChip label={kinds.board} isOn={isOn('board')} onPress={() => pick('board')} /> : null}
      {(['nameGrade', 'flash', 'send'] as const).map((kind) => (
        <EditorChip key={kind} label={kinds[kind]} isOn={isOn(kind)} onPress={() => pick(kind)} />
      ))}
      <EditorChip
        label={counted === null ? t('editor.askTries') : sentIn(counted)}
        isOn={isOn('attempts')}
        onPress={() => pick('attempts')}
      />
      <EditorChip label={t('editor.more')} icon="sticker" onPress={() => openRow('emoji')} />
    </EditorRow>
  );
}

const Back = ({ tools }: { tools: EditorTools }) => {
  const { t } = useTranslation('video');
  return <EditorIconButton icon="chevron.left" label={t('editor.back')} onPress={() => tools.openRow('pick')} />;
};

function EmojiRow({ tools, isFull }: { tools: EditorTools; isFull: boolean }) {
  return (
    <EditorRow before={<Back tools={tools} />}>
      {EMOJI.map((emoji) => (
        <PressableSurface
          key={emoji}
          onPress={() => tools.addEmoji(emoji)}
          disabled={isFull}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={emoji}
          style={styles.emoji}
        >
          <Text allowFontScaling={false} style={styles.face}>
            {emoji}
          </Text>
        </PressableSurface>
      ))}
    </EditorRow>
  );
}

function TriesRow({ tools }: { tools: EditorTools }) {
  const { t } = useTranslation('video');
  const { nameOf } = useStickerNames();
  const { chosen, changeTries } = tools;
  return (
    <EditorRow before={<Back tools={tools} />}>
      <HoldButton icon="minus" label={t('editor.fewerTries')} onStep={() => changeTries(-1)} />
      <View style={styles.tries}>
        <CompareText variant="body" numeric color={storyColors.label} numberOfLines={1}>
          {chosen ? nameOf(chosen) : null}
        </CompareText>
      </View>
      <HoldButton icon="plus" label={t('editor.moreTries')} onStep={() => changeTries(1)} />
    </EditorRow>
  );
}

/** How long the board stays up before the video. */
function LengthRow({ edit, tools }: Pick<StickersPanelProps, 'edit' | 'tools'>) {
  const { t } = useTranslation('video');
  const { secondsOf } = useStickerNames();
  const now = cardOf(edit)?.ms;
  return (
    <EditorRow before={<Back tools={tools} />} choiceOf={t('editor.cardLength')}>
      {CARD_CHOICES_MS.map((ms) => {
        const { short, spoken } = secondsOf(ms);
        return (
          <EditorChip
            key={ms}
            label={short}
            spoken={spoken}
            isPicked={ms === now}
            onPress={() => tools.setCardLength(ms)}
          />
        );
      })}
    </EditorRow>
  );
}

const styles = StyleSheet.create({
  emoji: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  face: textStyles.largeTitle,
  tries: { minWidth: 96, alignItems: 'center' },
});
